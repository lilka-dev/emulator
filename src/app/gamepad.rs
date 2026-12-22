use gilrs::{Axis, Button, Gilrs};
use iced::{
    Subscription,
    futures::{SinkExt, Stream, StreamExt, channel::mpsc},
};
use lilka_emulator::controls::{PadButton, PadState};
use std::time::Duration;

const STICK_THRESHOLD: f32 = 0.5;

fn native(button: PadButton) -> Button {
    match button {
        PadButton::DPadUp => Button::DPadUp,
        PadButton::DPadDown => Button::DPadDown,
        PadButton::DPadLeft => Button::DPadLeft,
        PadButton::DPadRight => Button::DPadRight,
        PadButton::South => Button::South,
        PadButton::East => Button::East,
        PadButton::West => Button::West,
        PadButton::North => Button::North,
        PadButton::Select => Button::Select,
        PadButton::Start => Button::Start,
        PadButton::LeftBumper => Button::LeftTrigger,
        PadButton::RightBumper => Button::RightTrigger,
        PadButton::LeftTrigger => Button::LeftTrigger2,
        PadButton::RightTrigger => Button::RightTrigger2,
        PadButton::LeftThumb => Button::LeftThumb,
        PadButton::RightThumb => Button::RightThumb,
    }
}

fn press_stick(state: &mut PadState, x: f32, y: f32) {
    if x <= -STICK_THRESHOLD {
        state.press(PadButton::DPadLeft);
    } else if x >= STICK_THRESHOLD {
        state.press(PadButton::DPadRight);
    }
    if y <= -STICK_THRESHOLD {
        state.press(PadButton::DPadDown);
    } else if y >= STICK_THRESHOLD {
        state.press(PadButton::DPadUp);
    }
}

fn read(gilrs: &Gilrs) -> PadState {
    let mut state = PadState::default();
    for (_, pad) in gilrs.gamepads() {
        for button in PadButton::ALL {
            if pad.is_pressed(native(button)) {
                state.press(button);
            }
        }
        press_stick(
            &mut state,
            pad.value(Axis::LeftStickX),
            pad.value(Axis::LeftStickY),
        );
    }
    state
}

fn poll(sender: mpsc::UnboundedSender<PadState>) {
    let mut gilrs = match Gilrs::new() {
        Ok(gilrs) => gilrs,
        Err(error) => {
            eprintln!("Gamepad: {error}");
            return;
        }
    };
    let mut previous = PadState::default();
    while !sender.is_closed() {
        if gilrs
            .next_event_blocking(Some(Duration::from_millis(500)))
            .is_none()
        {
            continue;
        }
        let state = read(&gilrs);
        if state != previous {
            previous = state;
            let _ = sender.unbounded_send(state);
        }
    }
}

fn states() -> impl Stream<Item = PadState> {
    iced::stream::channel(16, async |mut output: mpsc::Sender<PadState>| {
        let (sender, mut receiver) = mpsc::unbounded();
        if let Err(error) = std::thread::Builder::new()
            .name("gamepad".into())
            .spawn(move || poll(sender))
        {
            eprintln!("Gamepad: {error}");
        }
        while let Some(state) = receiver.next().await {
            if output.send(state).await.is_err() {
                break;
            }
        }
    })
}

pub fn subscription() -> Subscription<PadState> {
    Subscription::run(states)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stick_acts_as_dpad() {
        let mut state = PadState::default();
        press_stick(&mut state, 0.2, -0.3);
        assert_eq!(state, PadState::default());
        press_stick(&mut state, -0.9, 0.7);
        assert!(state.is_pressed(PadButton::DPadLeft));
        assert!(state.is_pressed(PadButton::DPadUp));
        assert!(!state.is_pressed(PadButton::DPadRight));
    }
}
