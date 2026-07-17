# Design System

## Theme

Restrained clinical product interface for a calm, trustworthy and efficient care workflow. Use a light neutral canvas, quiet teal actions and a dark navigation rail only for the authenticated workspace.

## Foundations

- System sans-serif type with a compact product scale.
- OKLCH tokens defined in `frontend/index.html`.
- 8–12px corners; borders define surfaces and any shadow stays tight.
- State is always expressed with a label and icon/dot, never colour alone.

## Components

- Buttons: primary teal, outlined secondary, quiet text, and explicit danger variants.
- Forms: visible labels, 44px-minimum controls, focus rings and contextual help/error messages.
- Statuses: booked, completed and cancelled badges have text labels.
- Panels: a single flat surface with a 1px outline; no nested or decorative cards.

## Accessibility

Use semantic landmarks, visible keyboard focus, `aria-live` feedback, sufficient contrast and reduced-motion alternatives. This implementation targets WCAG 2.2 AA practices but is not a certification.
