# REPLICA design

The landing page uses a pinned illustration in one continuous dark field. A brief opening assembles a stack of luminous contours. Scroll then separates the contours into visits and connects them into a conceptual timeline. Chapter links make each stage reachable directly. Reduced-motion users see the same content with a static illustration.

The dashboard is a longitudinal patient folio. A pale lavender navigation rail and roster frame an ink-violet patient header. Underneath, the chart is the focal point. History and recent visits share a lower spread, and recorded values are available in a table. An empty trajectory has a neutral grid and a clear next action.

- Ink #172B45, night #10253E, navy #193C60, blue #275C88, paper #FAF7F0, light beige #EAE3D5. The canvas uses muted blue and beige illumination.
- Palatino or Georgia for display typography, Segoe UI for clinical controls and data
- Left-aligned editorial hierarchy, tabular scores, visible keyboard focus, motion limited to the landing artwork with a reduced motion fallback


## Workspace (after sign-in)

- Sidebar #301934 with a gold (#d9bf8c) active marker; paper background #fbf9f5; violet #7851A9 for actions and data.
- Headings use the display serif; numbers use the sans with tabular figures. Bold is kept for labels and values.
- Data colors: violet tints for CDR-SB bands and domain ratings; rose #a23f62 for a recorded increase in impairment; green #3f7a62 for a decrease. Color is never the only cue (arrows, signs and labels carry the meaning).
- Charts are SVG. Server-rendered visuals need no JavaScript; the patient chart is drawn in the browser and has a keyboard path and a values table.
