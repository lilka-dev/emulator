pub const BUTTONS: [(&str, u8); 10] = [
    ("Up", 38),
    ("Down", 41),
    ("Left", 39),
    ("Right", 40),
    ("A", 5),
    ("B", 6),
    ("C", 10),
    ("D", 9),
    ("Select", 0),
    ("Start", 4),
];
pub const DEFAULT_KEYS: [&str; 10] = [
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "z",
    "x",
    "c",
    "v",
    "Tab",
    "Enter",
];

pub fn key_name(key: &iced::keyboard::Key) -> String {
    match key {
        iced::keyboard::Key::Character(value) => value.to_lowercase(),
        iced::keyboard::Key::Named(value) => format!("{value:?}"),
        _ => String::new(),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum PadButton {
    DPadUp,
    DPadDown,
    DPadLeft,
    DPadRight,
    South,
    East,
    West,
    North,
    Select,
    Start,
    LeftBumper,
    RightBumper,
    LeftTrigger,
    RightTrigger,
    LeftThumb,
    RightThumb,
}

impl PadButton {
    pub const ALL: [Self; 16] = [
        Self::DPadUp,
        Self::DPadDown,
        Self::DPadLeft,
        Self::DPadRight,
        Self::South,
        Self::East,
        Self::West,
        Self::North,
        Self::Select,
        Self::Start,
        Self::LeftBumper,
        Self::RightBumper,
        Self::LeftTrigger,
        Self::RightTrigger,
        Self::LeftThumb,
        Self::RightThumb,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::DPadUp => "Вгору",
            Self::DPadDown => "Вниз",
            Self::DPadLeft => "Ліворуч",
            Self::DPadRight => "Праворуч",
            Self::South => "A / Хрестик",
            Self::East => "B / Коло",
            Self::West => "X / Квадрат",
            Self::North => "Y / Трикутник",
            Self::Select => "Select",
            Self::Start => "Start",
            Self::LeftBumper => "LB / L1",
            Self::RightBumper => "RB / R1",
            Self::LeftTrigger => "LT / L2",
            Self::RightTrigger => "RT / R2",
            Self::LeftThumb => "L3",
            Self::RightThumb => "R3",
        }
    }
}

pub const DEFAULT_PAD: [PadButton; 10] = [
    PadButton::DPadUp,
    PadButton::DPadDown,
    PadButton::DPadLeft,
    PadButton::DPadRight,
    PadButton::East,
    PadButton::South,
    PadButton::West,
    PadButton::North,
    PadButton::Select,
    PadButton::Start,
];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PadState(u16);

impl PadState {
    pub fn press(&mut self, button: PadButton) {
        self.0 |= 1 << button as u16;
    }

    pub fn is_pressed(self, button: PadButton) -> bool {
        self.0 & (1 << button as u16) != 0
    }

    pub fn newly_pressed(self, previous: Self) -> Option<PadButton> {
        PadButton::ALL
            .into_iter()
            .find(|&button| self.is_pressed(button) && !previous.is_pressed(button))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newly_pressed_ignores_held_buttons() {
        let mut held = PadState::default();
        held.press(PadButton::DPadUp);
        let mut both = held;
        both.press(PadButton::RightThumb);
        assert_eq!(both.newly_pressed(held), Some(PadButton::RightThumb));
        assert_eq!(held.newly_pressed(both), None);
    }
}
