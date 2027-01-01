//! WebKitGTK keeps trackpad pinches to itself and enlarges the whole window's
//! picture. They are caught here first and sent to the page, which zooms the PDF.

use gtk::gdk::{Event, EventTouchpadPinch, EventType};
use gtk::glib::{object::IsA, Propagation};
use gtk::prelude::*;
use serde::Serialize;
use std::cell::Cell;
use tauri::{Emitter, WebviewWindow};

/// A change of scale since the last message, and where the fingers are.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Pinch {
    factor: f64,
    x: f64,
    y: f64,
}

/// Calls `tell` for each step of a pinch on the widget, which never sees it.
fn catch(widget: &impl IsA<gtk::Widget>, tell: impl Fn(Pinch) + 'static) {
    // The system reports the scale since the pinch began.
    let last = Cell::new(1.0);
    widget.connect_event(move |_, event: &Event| {
        if event.event_type() != EventType::TouchpadPinch {
            return Propagation::Proceed;
        }
        if let Some(pinch) = event.downcast_ref::<EventTouchpadPinch>() {
            let scale = pinch.scale();
            // Every pinch begins at exactly 1.
            let factor = scale / last.replace(scale);
            if scale != 1.0 && factor.is_finite() && factor > 0.0 {
                let (x, y) = pinch.position();
                tell(Pinch { factor, x, y });
            }
        }
        Propagation::Stop
    });
}

pub fn listen(window: &WebviewWindow) -> tauri::Result<()> {
    let target = window.clone();
    window.with_webview(move |webview| {
        catch(&webview.inner(), move |pinch| {
            let _ = target.emit("pinch", pinch);
        });
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use gtk::{gdk, glib};
    use gtk::glib::translate::{ToGlibPtr, ToGlibPtrMut};
    use std::{cell::RefCell, rc::Rc};

    #[test]
    fn reports_each_step_of_a_pinch() {
        // Needs a display, which not every build machine has.
        if gtk::init().is_err() {
            return;
        }
        let widget = gtk::DrawingArea::new();
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        window.add(&widget);
        window.show_all();
        let seen = Rc::new(RefCell::new(Vec::new()));
        let out = seen.clone();
        catch(&widget, move |p| out.borrow_mut().push(p.factor));
        for scale in [1.0, 1.1, 1.21, 1.0, 0.5] {
            let mut event = Event::new(EventType::TouchpadPinch);
            unsafe {
                let stash: glib::translate::StashMut<'_, *mut gdk::ffi::GdkEvent, _> = event.to_glib_none_mut();
                let raw = stash.0 as *mut gdk::ffi::GdkEventTouchpadPinch;
                (*raw).scale = scale;
                // The event owns a reference to its window and releases it.
                (*raw).window = widget.window().unwrap().to_glib_full();
            }
            assert!(widget.event(&event));
        }
        let seen = seen.borrow();
        assert_eq!(seen.len(), 3);
        for (got, want) in seen.iter().zip([1.1, 1.1, 0.5]) {
            assert!((got - want).abs() < 1e-9, "{got} {want}");
        }
    }
}
