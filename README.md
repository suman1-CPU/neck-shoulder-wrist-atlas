# Neck, shoulder and wrist atlas

A 3D page that explains written findings about the neck, the right shoulder, the wrists and the arteries of the arms. It works in the browser on a computer, a tablet or a phone.

- Every finding can be read in plain English or in clinical wording, and says where it comes from.
- A slider goes from the model without the findings to the model with them.
- The model can be cut open, looked at like an MRI, and followed along a nerve from the neck to the fingers.

## What it is not

The body is a standard anatomy model in typical female proportions, not a scan of a person. Shapes follow the written reports. Sizes are illustrations unless a report gives a figure, and the page says so wherever this matters. It is meant for explaining, not for diagnosis or treatment.

## Running it

There is no build step, and the page loads nothing from other websites. Any simple web server will do:

```
python3 -m http.server 8000
```

Then open http://localhost:8000 in a browser that supports WebGL 2.

## What is where

| Folder | What it holds |
| --- | --- |
| `src/` | the page: 3D engine, interface, findings, MRI look, nerve route |
| `data/` | the 3D model |
| `vendor/` | three.js |

The programs that shaped the model are not part of this repository.

## Licence

CC BY-SA 4.0, see [LICENSE](LICENSE). Sources and changes are listed in [CREDITS.md](CREDITS.md).
