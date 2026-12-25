# Design System

## Theme — Harbour Health

Harbour Health is a calm Melbourne bay-side clinical interface anchored around one unifying idea: **time becomes light**.

* **Patient surfaces (`index.html`):** Warm architectural paper (`#FAF8F1`), deep bay ink (`#092F2A`), quiet jade actions (`#095348`), sage selection tints (`#E4EDDF`), and apricot daylight markers (`#FFAD68`). On the opening hero, the Melbourne clinic room is framed through a semicircular architectural arch whose outer hairline rim serves as the daylight dial (`8:30 am` to `8:30 pm` Melbourne time); past `6:45 pm`, the surrounding field settles once into evening dusk (`#07221D`) with warm paper ink so contrast never passes through an illegible mid-tone.
* **Appointment pass:** Confirmed bookings resolve across a drawn horizon rule into a deep evergreen pass (`#093D34`) paired with the Melbourne bay linocut print, selectable typography, RFC 5545 `.ics` export, and a clean print stylesheet.
* **Staff operations (`/admin.html`):** A completely separate document and bundle featuring an evergreen navigation rail (`#093D34`), desk-diary ruled calendar grid, sticky clinician headers, and an integrated right-hand visit details inspector.
* **Booking Observatory (`/observatory.html`):** A separate optional engineering showcase set against deep bay night (`#041E19`), pairing a bevelled isometric optical glass tile with mint (`#AEEDCA`) and apricot (`#FFAD68`) request trajectories and a deterministic, reversible timeline player.

## Foundations

* **Typography:** Self-hosted subsetted variable **Newsreader** (optical sizing `14–72`, regular + italic) for editorial headlines, dates, and oversized clocks, paired with self-hosted **Hanken Grotesk** (`400–700`, tabular numerals for times and schedules) for controls, forms, and dense operational tables.
* **Colour tokens:** Defined in `frontend/src/styles/tokens.css` with OKLCH values and tested hex fallbacks, plus explicit semantic tokens for booked, completed, cancelled, warning, and destructive states.
* **Geometry and elevation:** 1px structural rules (`#C0CAC0`), disciplined radii (`6px`–`14px`, pill radii reserved for small controls and primary hero pills), and flat surfaces. Optical glass is reserved exclusively for the Booking Observatory.
* **Clinician representation:** Dr Mei Chen uses the dedicated portrait asset; other fictional clinicians use individualized architectural arch-and-sun monograms drawn from the clinic palette rather than cloned photos or generic grey circles.

## Components

### Buttons

* **Primary:** Jade-filled buttons (`#095348`) for main workflow actions, switching to apricot with dark bay ink on dark surfaces.
* **Secondary:** Outlined warm-paper buttons for supporting actions.
* **Quiet:** Low-emphasis text buttons for non-primary controls.
* **Danger:** Explicitly styled buttons for cancellations and irreversible operations.
* All common interactive controls maintain a minimum 44px touch target height and clear hover, focus, disabled, and loading states.

### Forms

* Display persistent, visible labels and `autocomplete` hints for every control.
* Use a minimum interactive height of 44px and high-contrast keyboard focus rings (`:focus-visible`).
* Place contextual instructions near the relevant field and associate validation errors directly with affected controls.

### Statuses

* Represent `Booked` (rendered as `Confirmed` where appropriate without implying message delivery), `Completed`, and `Cancelled` visits with readable text pills pairing colour with a dot/icon and clear text label.

## Accessibility

Target WCAG 2.2 Level AA practices as a practical engineering standard.

The interface uses semantic landmarks, skip navigation, logical heading hierarchy, genuine links and buttons, keyboard-accessible tabs and range instruments, focus-trapped modals with Escape handling and focus restoration (reserved strictly for consequential confirmations), `aria-live` status announcements, textual transcripts for Observatory replays, non-drag rescheduling alongside pointer drag, and full `prefers-reduced-motion` support.

Automated and manual accessibility checks inform development, without claiming formal accessibility certification or compliance.
