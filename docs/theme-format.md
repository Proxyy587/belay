# Theme file format (version 1)

A Belay theme is one JSON file, usually named `<name>.belaytheme.json`. Settings, Notch appearance, Theme, Import reads it and
shows it on the notch before anything is saved; Export writes it. Reader: `apps/mac/Sources/Belay/Settings/ThemeLogic.swift`.

Every key is optional. A key you leave out keeps the value of the theme you were using, so a file can be two lines:

```json
{ "belayTheme": 1, "name": "Ocean", "accent": "#3D7FA6" }
```

| Key | Type | Range or values | Meaning |
|---|---|---|---|
| `belayTheme` | number | `1` | Format version. Written on export; not required. |
| `name` | string | up to 40 characters | Shown in the theme list. A taken name gets a number ("Ocean 2"). Missing: "Imported theme". |
| `uiFont` | string | a font family, or `System` | Interface font. |
| `monoFont` | string | a font family, or `System Mono` | Status lines and numbers. |
| `textScale` | number | 0.85 to 1.3 | |
| `statusUppercase` | boolean | | |
| `statusTracking` | number | 0 to 2 (points) | |
| `ink` | colour | `#RRGGBB` or `#RGB` | Text colour. |
| `ink2Opacity`, `ink3Opacity` | number | 0.4 to 0.9, 0.25 to 0.7 | Secondary and tertiary text. Tertiary is never drawn below 0.6 on dark surfaces. |
| `accent`, `live` | colour | | Selection and sliders; things running right now. |
| `background` | string | `solid`, `glass` | Open notch surface. The closed notch is always solid. |
| `backgroundColor` | colour | | |
| `glassTint` | number | 0 to 0.9 | |
| `shadow` | number | 0 to 1 | |
| `width` | number | 360 to 560 (points) | |
| `roundness` | number | 0.5 to 1.6 | |
| `density` | string | `compact`, `regular`, `comfortable` | |
| `speed` | number | 0.6 to 1.6 | |
| `blur` | number | 0 to 16 (points) | |
| `bounce` | number | 0 to 0.3 | |
| `motion` | string | `system`, `full`, `reduced` | |

## How a file is read
- Numbers outside their range are clamped. A value of the wrong type or an invalid colour is skipped. Each correction is listed on the page.
- Unknown keys are ignored. `rows` (what the notch shows) is ignored: it belongs to the user, not to the look.
- A file with none of the keys above is refused ("not a theme").
- Old exports (a plain encoded theme) still import.

## Colours and readability
Themes describe the dark face, which the notch always uses and Base camp uses in dark mode. In a light Base camp window Belay
keeps its own ink and darkens `live`; `accent` is used as is. After import, and while editing, Settings measures (WCAG 2.x):

- text, secondary text and tertiary text on `backgroundColor`: 4.5 to 1;
- `live` on the notch and darkened on white: 4.5 to 1;
- `accent` on the notch and on white: 3 to 1.

A failing pairing is named under "Readability". It is a warning, never a block. Every built-in theme passes (themes self-test).
