# Design System

## Theme

A restrained clinical product interface designed for calm, trustworthy, and efficient care workflows.

Use a light neutral canvas, quiet teal actions, and a dark navigation rail reserved for authenticated workspaces.

## Foundations

* Use a system sans-serif typeface with a compact, readable product scale.
* Define colour and interface tokens using OKLCH values in the frontend stylesheets.
* Use corner radii between 8px and 12px.
* Define surfaces primarily through 1px borders.
* Keep shadows subtle, tight, and functional.
* Communicate state through text labels and supporting icons or dots, never through colour alone.
* Maintain consistent spacing, alignment, and visual hierarchy across patient and administrative workflows.

## Components

### Buttons

* **Primary:** Teal-filled buttons for the main action within a workflow.
* **Secondary:** Outlined buttons for alternative or supporting actions.
* **Quiet:** Low-emphasis text buttons for non-primary controls.
* **Danger:** Explicitly styled buttons for destructive or consequential actions.
* Use clear action-oriented labels.
* Provide visible hover, focus, disabled, loading, and pressed states.

### Forms

* Display persistent, visible labels for every control.
* Use a minimum interactive height of 44px.
* Provide clearly visible keyboard focus indicators.
* Place contextual instructions near the relevant field.
* Present validation errors next to the affected control and explain how to correct them.
* Do not rely on placeholder text as a replacement for a label.
* Make required and optional fields clear before submission.

### Statuses

* Represent booked, completed, and cancelled appointments with readable text badges.
* Pair colour with a label and supporting icon or dot.
* Maintain sufficient contrast across every status state.
* Use consistent status language throughout the patient portal and administrative workspace.

### Panels

* Use a single, flat surface with a 1px outline.
* Avoid unnecessary nesting and decorative card layers.
* Group content according to user tasks rather than visual decoration.
* Use headings, spacing, and dividers to communicate structure.
* Reserve shadows for cases where elevation communicates meaningful interaction or hierarchy.

## Accessibility

Target WCAG 2.2 Level AA practices as a practical engineering standard.

Use semantic landmarks and heading structure, complete keyboard access, visible focus indicators, properly associated labels, accessible `aria-live` feedback, sufficient colour contrast, non-colour-only status communication, understandable validation messages, and reduced-motion alternatives.

Automated and manual accessibility checks should support development, but the implementation does not claim formal accessibility certification or compliance.
