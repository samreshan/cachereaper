//! One thing at a time, and no quitting in the middle of it.
//!
//! Scans and file changes run on worker threads, so two of them can overlap and
//! the process can end while a folder is half deleted. [`Gate`] is the one slot
//! they all share. A command takes it with [`Gate::begin`], which never waits:
//! a busy slot is an error the interface can show, so this cannot deadlock with
//! the interface's own lock in `gui/dist/core/scan.js`. That lock is stricter
//! than this one, so in normal use these errors are never seen.
//!
//! While a file change holds the slot, closing the window and quitting are held
//! back, and the app quits by itself when the change ends. A scan only reads
//! files, so it holds nothing back.
//!
//! # The event
//!
//! `waiting-to-close` is sent each time something is held back:
//!
//! ```json
//! { "reason": "quit", "activity": "clean", "limit_ms": 300000 }
//! ```
//!
//! * `reason`: `quit` (the window or the app was closed), or `update` (a
//!   downloaded update is ready to install, then the app restarts).
//! * `activity`: what is being waited for. `clean`, `trash`, `quarantine`,
//!   `restore`, `expire` or `update`. Never `scan`: a quit ends it and an update
//!   cancels it.
//! * `limit_ms`: how long it may go without progress; see [`STALL_LIMIT`].
//!
//! Nothing follows a `quit`: the app is gone. After an `update` the app either
//! restarts or `update_install` returns an error.

use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};

pub const WAITING_EVENT: &str = "waiting-to-close";

/// How long a held quit or update waits for a change that shows no progress.
/// Every item a cleaning finishes starts it again, and time asleep is not
/// counted on macOS.
///
/// When it runs out the two differ:
///
/// * A quit goes ahead. A disk that stopped answering may never come back, and
///   the person asked to leave. What is cut short is something they chose to
///   remove, and its `started` line is already in the receipt, so History shows
///   it as interrupted. Moves are single renames with their own planned record.
/// * An update is not installed. It can wait, so it never interrupts a change.
///
/// Five minutes is a judgement, not a measurement: longer than one big folder
/// should need on a working disk, and short enough to sit through.
pub const STALL_LIMIT: Duration = Duration::from_secs(5 * 60);

const CLOSING: &str = "CacheReaper is closing. Open it again to continue.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Activity {
    Scan,
    Clean,
    Trash,
    Quarantine,
    Restore,
    Expire,
    Update,
}

impl Activity {
    /// Ending the process during this one can leave something half done.
    fn holds_exit(self) -> bool {
        self != Activity::Scan
    }

    /// Why nothing else can start. The same words as `busyReason` in scan.js.
    fn busy(self) -> &'static str {
        match self {
            Activity::Scan => "Wait for the scan to finish, then try again.",
            Activity::Update => {
                "An update is being installed. Try again after CacheReaper restarts."
            }
            _ => "Files are still being cleaned or moved. Try again when that is done.",
        }
    }
}

struct State {
    running: Option<Activity>,
    progress_at: Instant,
    /// A quit is held back. Nothing new may start, or it would never end.
    quit_asked: bool,
    /// The process is on its way out and nothing may hold it back again.
    leaving: bool,
}

pub struct Gate {
    state: Mutex<State>,
    freed: Condvar,
}

/// The slot, held until this is dropped, which includes a panic in the work.
pub struct Running(Arc<Gate>);

impl Running {
    /// Something finished, so the change is not stalled.
    pub fn progress(&self) {
        self.0.lock().progress_at = Instant::now();
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.0.lock().running = None;
        self.0.freed.notify_all();
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Exit {
    Now,
    /// `first` is false when an earlier request is already waiting.
    Wait {
        activity: Activity,
        first: bool,
    },
}

impl Gate {
    pub fn new() -> Arc<Self> {
        Arc::new(Gate {
            state: Mutex::new(State {
                running: None,
                progress_at: Instant::now(),
                quit_asked: false,
                leaving: false,
            }),
            freed: Condvar::new(),
        })
    }

    /// No code that can panic runs under this lock, and a poisoned one must not
    /// be what keeps the app from quitting.
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Take the slot, or say in plain words why it is not free. Never waits.
    pub fn begin(self: &Arc<Self>, activity: Activity) -> Result<Running, String> {
        self.take(self.lock(), activity)
    }

    fn take(
        self: &Arc<Self>,
        mut state: MutexGuard<'_, State>,
        activity: Activity,
    ) -> Result<Running, String> {
        if state.quit_asked || state.leaving {
            return Err(CLOSING.to_string());
        }
        if let Some(running) = state.running {
            return Err(running.busy().to_string());
        }
        state.running = Some(activity);
        state.progress_at = Instant::now();
        Ok(Running(self.clone()))
    }

    /// Why an update cannot start now, before anything is downloaded. A scan is
    /// no reason: it is cancelled when the download is ready.
    pub fn check_updatable(&self) -> Result<(), String> {
        match self.lock().running {
            Some(running) if running.holds_exit() => Err(running.busy().to_string()),
            _ => Ok(()),
        }
    }

    /// Take the slot for installing an update, waiting for what holds it.
    /// `waiting` is called once if there is something to wait for.
    pub fn begin_update(
        self: &Arc<Self>,
        limit: Duration,
        waiting: impl FnOnce(Activity),
    ) -> Result<Running, String> {
        let running = self.lock().running;
        if let Some(activity) = running {
            waiting(activity);
        }
        let state = self.wait_until_free(limit);
        match state.running {
            Some(Activity::Scan) => Err("The update was not installed because the scan is still running. Try again when it is done.".to_string()),
            Some(_) => Err("The update was not installed because files are still being cleaned or moved. Try again when that is done.".to_string()),
            None => self.take(state, Activity::Update),
        }
    }

    /// Returns when the slot is free, or when what holds it has shown no
    /// progress for `limit`. The caller looks at the state to see which.
    fn wait_until_free(&self, limit: Duration) -> MutexGuard<'_, State> {
        let asked = Instant::now();
        let mut state = self.lock();
        while state.running.is_some() {
            let quiet = state.progress_at.max(asked).elapsed();
            let Some(left) = limit.checked_sub(quiet).filter(|left| !left.is_zero()) else {
                break;
            };
            state = self
                .freed
                .wait_timeout(state, left)
                .unwrap_or_else(|error| error.into_inner())
                .0;
        }
        state
    }

    /// Someone wants to quit. Answers at once.
    fn ask_to_exit(&self) -> Exit {
        let mut state = self.lock();
        match state.running {
            Some(activity) if activity.holds_exit() && !state.leaving => {
                let first = !state.quit_asked;
                state.quit_asked = true;
                Exit::Wait { activity, first }
            }
            _ => {
                state.leaving = true;
                Exit::Now
            }
        }
    }

    /// Wait out a held quit. Afterwards nothing can hold the app back.
    fn wait_to_leave(&self, limit: Duration) {
        self.wait_until_free(limit).leaving = true;
    }

    pub fn quit_asked(&self) -> bool {
        self.lock().quit_asked
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    Quit,
    Update,
}

#[derive(Clone, Serialize)]
struct Waiting {
    reason: Reason,
    activity: Activity,
    limit_ms: u64,
}

pub fn announce(app: &AppHandle, reason: Reason, activity: Activity) {
    let _ = app.emit(
        WAITING_EVENT,
        Waiting {
            reason,
            activity,
            limit_ms: STALL_LIMIT.as_millis() as u64,
        },
    );
}

/// Whether a quit has to wait. If so the interface is told, and the app quits by
/// itself later. Called on the main thread, so it never waits here.
fn hold_exit(app: &AppHandle) -> bool {
    let gate = app.state::<Arc<Gate>>().inner().clone();
    match gate.ask_to_exit() {
        Exit::Now => false,
        Exit::Wait { activity, first } => {
            announce(app, Reason::Quit, activity);
            if first {
                let app = app.clone();
                std::thread::spawn(move || {
                    gate.wait_to_leave(STALL_LIMIT);
                    app.exit(0);
                });
            }
            true
        }
    }
}

/// The run loop's side: the close button, and `exit` from inside the app.
pub fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::WindowEvent {
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if hold_exit(app) => api.prevent_close(),
        // Tauri ignores `prevent_exit` for a restart. The only restart is in
        // `update_install`, which holds the slot itself before it gets there.
        RunEvent::ExitRequested { code, api, .. }
            if code != Some(tauri::RESTART_EXIT_CODE) && hold_exit(app) =>
        {
            api.prevent_exit()
        }
        _ => {}
    }
}

/// Command-Q, Quit in the Dock and logging out never reach `ExitRequested`. They
/// call `terminate:`, AppKit asks the app delegate, and tao's delegate has no
/// answer, so the process ends. This gives it one.
///
/// A held quit answers "cancel" and quits later. For a logout that means macOS
/// stops logging out and says CacheReaper interrupted it.
#[cfg(target_os = "macos")]
pub fn answer_terminate(app: &AppHandle) -> bool {
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{class, ffi, msg_send, sel, MainThreadMarker};
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    const TERMINATE_CANCEL: usize = 0;
    const TERMINATE_NOW: usize = 1;

    extern "C-unwind" fn should_terminate(
        _delegate: *mut AnyObject,
        _command: Sel,
        _sender: *mut AnyObject,
    ) -> usize {
        match APP.get() {
            Some(app) if hold_exit(app) => TERMINATE_CANCEL,
            _ => TERMINATE_NOW,
        }
    }

    if MainThreadMarker::new().is_none() {
        return false;
    }
    let _ = APP.set(app.clone());
    // SAFETY: this is the main thread, and tao set the delegate before the run
    // loop started and keeps it for the life of the app. The function has the
    // signature of `applicationShouldTerminate:`, which the type string spells
    // out: NSUInteger, self, _cmd, sender. `class_addMethod` never replaces an
    // existing method, so if tao gains its own this returns false.
    unsafe {
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![ns_app, delegate];
        let Some(delegate) = delegate.as_ref() else {
            return false;
        };
        let class: *const AnyClass = delegate.class();
        let answer: Imp = std::mem::transmute::<
            extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize,
            Imp,
        >(should_terminate);
        ffi::class_addMethod(
            class.cast_mut(),
            sel!(applicationShouldTerminate:),
            answer,
            c"Q@:@".as_ptr(),
        )
        .as_bool()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHANGES: [Activity; 6] = [
        Activity::Clean,
        Activity::Trash,
        Activity::Quarantine,
        Activity::Restore,
        Activity::Expire,
        Activity::Update,
    ];
    const LONG: Duration = Duration::from_secs(30);

    fn refused(result: Result<Running, String>) -> String {
        result.err().expect("the slot was free")
    }

    #[test]
    fn nothing_overlaps_and_the_slot_frees_itself() {
        let gate = Gate::new();
        for held in CHANGES.into_iter().chain([Activity::Scan]) {
            let running = gate.begin(held).unwrap();
            for other in CHANGES.into_iter().chain([Activity::Scan]) {
                assert_eq!(refused(gate.begin(other)), held.busy());
            }
            assert_eq!(gate.check_updatable().is_err(), held != Activity::Scan);
            drop(running);
            assert!(gate.check_updatable().is_ok());
        }
    }

    /// scan.js reads "cancelled" in an error as "the person stopped the scan".
    #[test]
    fn a_refusal_never_reads_as_a_cancelled_scan() {
        for activity in CHANGES.into_iter().chain([Activity::Scan]) {
            assert!(!activity.busy().to_lowercase().contains("cancelled"));
        }
        assert!(!CLOSING.to_lowercase().contains("cancelled"));
    }

    #[test]
    fn only_one_of_many_threads_gets_in() {
        let gate = Gate::new();
        let start = std::sync::Barrier::new(8);
        let inside = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        start.wait();
                        gate.begin(Activity::Clean).ok()
                    })
                })
                .collect();
            let held: Vec<_> = threads
                .into_iter()
                .filter_map(|thread| thread.join().unwrap())
                .collect();
            held.len()
        });
        assert_eq!(inside, 1);
    }

    #[test]
    fn a_panic_in_the_work_frees_the_slot() {
        let gate = Gate::new();
        let inner = gate.clone();
        let worker = std::thread::spawn(move || {
            let _running = inner.begin(Activity::Clean).unwrap();
            panic!("expected by this test");
        });
        assert!(worker.join().is_err());
        assert_eq!(gate.ask_to_exit(), Exit::Now);
    }

    #[test]
    fn quitting_is_immediate_when_idle_or_scanning() {
        assert_eq!(Gate::new().ask_to_exit(), Exit::Now);

        let gate = Gate::new();
        let _scan = gate.begin(Activity::Scan).unwrap();
        assert_eq!(gate.ask_to_exit(), Exit::Now);
    }

    #[test]
    fn nothing_starts_once_the_app_is_leaving() {
        let gate = Gate::new();
        assert_eq!(gate.ask_to_exit(), Exit::Now);
        assert_eq!(refused(gate.begin(Activity::Clean)), CLOSING);
    }

    #[test]
    fn every_change_holds_a_quit_until_it_ends() {
        for activity in CHANGES {
            let gate = Gate::new();
            let running = gate.begin(activity).unwrap();
            let wait = |first| Exit::Wait { activity, first };
            assert_eq!(gate.ask_to_exit(), wait(true));
            assert_eq!(gate.ask_to_exit(), wait(false), "a second waiter started");

            let waiting = gate.clone();
            let (left, leaving) = std::sync::mpsc::channel();
            let waiter = std::thread::spawn(move || {
                waiting.wait_to_leave(LONG);
                left.send(()).unwrap();
            });
            assert!(
                leaving.recv_timeout(Duration::from_millis(50)).is_err(),
                "left in the middle of a change"
            );

            drop(running);
            // The interface scans again as soon as a cleaning returns. That must
            // not take the slot back and keep the app open.
            assert_eq!(refused(gate.begin(Activity::Scan)), CLOSING);
            leaving.recv_timeout(LONG).expect("never left");
            waiter.join().unwrap();
            assert_eq!(gate.ask_to_exit(), Exit::Now);
        }
    }

    #[test]
    fn a_stalled_change_cannot_hold_a_quit_forever() {
        let gate = Gate::new();
        let _stuck = gate.begin(Activity::Clean).unwrap();
        assert!(matches!(gate.ask_to_exit(), Exit::Wait { .. }));
        gate.wait_to_leave(Duration::from_millis(30));
        assert_eq!(gate.ask_to_exit(), Exit::Now);
    }

    #[test]
    fn progress_starts_the_limit_again() {
        let gate = Gate::new();
        let running = gate.begin(Activity::Clean).unwrap();
        let limit = Duration::from_millis(400);
        let begun = Instant::now();
        let worker = std::thread::spawn(move || {
            for _ in 0..12 {
                std::thread::sleep(Duration::from_millis(50));
                running.progress();
            }
        });
        let state = gate.wait_until_free(limit);
        assert!(state.running.is_none(), "gave up on a change that moved on");
        assert!(begun.elapsed() > limit);
        drop(state);
        worker.join().unwrap();
    }

    #[test]
    fn an_update_waits_for_a_change_and_then_holds_the_slot() {
        let gate = Gate::new();
        let running = gate.begin(Activity::Restore).unwrap();
        let (tell, told) = std::sync::mpsc::channel();
        let updating = gate.clone();
        let update = std::thread::spawn(move || {
            updating.begin_update(LONG, |activity| tell.send(activity).unwrap())
        });
        assert_eq!(told.recv_timeout(LONG).unwrap(), Activity::Restore);
        drop(running);
        let update = update.join().unwrap().unwrap();
        assert_eq!(
            refused(gate.begin(Activity::Clean)),
            Activity::Update.busy()
        );
        assert!(matches!(gate.ask_to_exit(), Exit::Wait { .. }));
        assert!(gate.quit_asked());
        drop(update);
    }

    #[test]
    fn an_update_never_interrupts_a_stalled_change() {
        for held in [Activity::Clean, Activity::Scan] {
            let gate = Gate::new();
            let running = gate.begin(held).unwrap();
            let refusal = refused(gate.begin_update(Duration::from_millis(30), |_| {}));
            assert!(refusal.starts_with("The update was not installed"));
            drop(running);
            assert!(gate.begin_update(LONG, |_| panic!("not busy")).is_ok());
        }
    }

    #[test]
    fn the_event_payload_is_what_the_interface_was_told() {
        let payload = Waiting {
            reason: Reason::Quit,
            activity: Activity::Clean,
            limit_ms: STALL_LIMIT.as_millis() as u64,
        };
        assert_eq!(
            serde_json::to_value(payload).unwrap(),
            serde_json::json!({"reason": "quit", "activity": "clean", "limit_ms": 300_000})
        );
    }
}
