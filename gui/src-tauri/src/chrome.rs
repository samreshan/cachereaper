//! The main window, and everything about it that differs by platform.
//!
//! On macOS the webview is transparent and the system draws what is behind it:
//! a window-wide visual effect view and, on macOS 26 or later, one real Liquid
//! Glass panel where the sidebar goes. The page leaves that rectangle clear and
//! paints everything else. macOS 11 to 15 have no glass class, so the effect
//! view does the whole job there.
//!
//! Everywhere else the window keeps its native frame and stays opaque.

use cachereaper_core::Theme;
use serde::Serialize;
use tauri::{AppHandle, WebviewWindowBuilder};

/// What the system is drawing behind the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Glass {
    Liquid,
    Vibrancy,
    None,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct WindowChrome {
    platform: &'static str,
    glass: Glass,
}

/// `None` hands the choice back to the system.
fn native_theme(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::System => None,
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
    }
}

pub fn apply_theme(app: &AppHandle, theme: Theme) {
    app.set_theme(native_theme(theme));
}

/// Create the window described in tauri.conf.json, where `create` is false so
/// that it can be themed and backed before anyone sees it.
pub fn open_main_window(app: &AppHandle, theme: Theme) -> tauri::Result<WindowChrome> {
    let config = app
        .config()
        .app
        .windows
        .first()
        .ok_or(tauri::Error::WindowNotFound)?;
    let builder = WebviewWindowBuilder::from_config(app, config)?.theme(native_theme(theme));

    #[cfg(target_os = "macos")]
    let glass = {
        let window = macos::style(builder).visible(false).build()?;
        let glass = macos::install_backdrop(&window)?;
        window.show()?;
        window.set_focus()?;
        glass
    };
    #[cfg(not(target_os = "macos"))]
    let glass = {
        builder.build()?;
        Glass::None
    };

    Ok(WindowChrome {
        platform: std::env::consts::OS,
        glass,
    })
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::runtime::AnyClass;
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSAutoresizingMaskOptions, NSGlassEffectView, NSVisualEffectBlendingMode,
        NSVisualEffectMaterial, NSVisualEffectView, NSWindow, NSWindowOrderingMode,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use tauri::{AppHandle, LogicalPosition, TitleBarStyle, WebviewWindow, WebviewWindowBuilder};

    use super::Glass;

    // These three match the sidebar in gui/dist/css/shell.css.
    const SIDEBAR_INSET: f64 = 8.0;
    const SIDEBAR_WIDTH: f64 = 232.0;
    const SIDEBAR_RADIUS: f64 = 18.0;

    /// In logical points. `x` is the left edge of the close button. `y` is not
    /// its top: the title bar is made `y` + the button's height tall and the
    /// buttons keep their distance from its bottom edge. On macOS 26 that is
    /// 9pt under a 14pt button, which puts their centres at `y - 2`, so this
    /// is 26pt down: the middle of the 52pt toolbar strip.
    const TRAFFIC_LIGHTS: LogicalPosition<f64> = LogicalPosition { x: 22.0, y: 28.0 };

    pub fn style<'a>(
        builder: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
    ) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
        builder
            .title_bar_style(TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(TRAFFIC_LIGHTS)
            .transparent(true)
    }

    /// Put the system materials behind the webview.
    ///
    /// Anything that stops this leaves `Glass::None`, which tells the page to
    /// paint the whole window itself.
    pub fn install_backdrop(window: &WebviewWindow) -> tauri::Result<Glass> {
        let Some(main_thread) = MainThreadMarker::new() else {
            return Ok(Glass::None);
        };
        // SAFETY: Tauri returns the live NSWindow it owns, which outlives this
        // borrow, and the marker above proves this is the main thread.
        let ns_window: &NSWindow = unsafe { &*window.ns_window()?.cast() };
        let Some(content) = ns_window.contentView() else {
            return Ok(Glass::None);
        };
        let bounds = content.bounds();

        // The binding looks the class up by name when it is first used and
        // panics if it is missing, so ask before touching it. Nothing links to
        // the symbol, which is what lets the same binary start on macOS 11.
        let glass = if AnyClass::get(c"NSGlassEffectView").is_some() {
            Glass::Liquid
        } else {
            Glass::Vibrancy
        };

        if glass == Glass::Liquid {
            let frame = NSRect::new(
                NSPoint::new(SIDEBAR_INSET, SIDEBAR_INSET),
                NSSize::new(SIDEBAR_WIDTH, bounds.size.height - 2.0 * SIDEBAR_INSET),
            );
            let panel =
                NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(main_thread), frame);
            panel.setCornerRadius(SIDEBAR_RADIUS);
            // Fixed to the left edge, as tall as the window allows.
            panel.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewHeightSizable
                    | NSAutoresizingMaskOptions::ViewMaxXMargin,
            );
            content.addSubview_positioned_relativeTo(&panel, NSWindowOrderingMode::Below, None);
        }

        // Added last and below everything, so it ends up behind the glass too.
        let backdrop =
            NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(main_thread), bounds);
        backdrop.setMaterial(match glass {
            Glass::Liquid => NSVisualEffectMaterial::UnderWindowBackground,
            _ => NSVisualEffectMaterial::Sidebar,
        });
        backdrop.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
        backdrop.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        content.addSubview_positioned_relativeTo(&backdrop, NSWindowOrderingMode::Below, None);

        Ok(glass)
    }
}
