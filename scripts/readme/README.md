# How the README is made

Everything on the front page is drawn from the real site or from real measurements. Nothing here is part of the clinic itself, and none of it is needed to run it.

| File                | What it does                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `drills/run.mjs`    | Runs the three drills against a throwaway stack and writes `drills/results.json`                              |
| `room/hero.ts`      | The opening picture. The site's own room and light, seen from any side                                        |
| `room/arches.ts`    | The four windows, finished by `windows.py`                                                                    |
| `room/close.ts`     | The last picture, finished by `close.py`                                                                      |
| `room/roll.mjs`     | Writes any of those drawings out as numbered pictures                                                         |
| `press.py`          | Presses numbered pictures into one looping AVIF and a still of it                                             |
| `people.mjs`        | Makes the staff member and the patient the film needs                                                         |
| `film.mjs`          | Films the site frame by frame, on a clock that only moves when the camera asks                                |
| `edit.py`           | Cuts the footage into the short film and the long one                                                         |
| `art.py`            | Draws the buttons, the rulers, the race, the outage and the row of rooms from `drills/results.json`           |

## The measurements

The drills ran on 31 December 2026 on one laptop, on the containers in this repository, with three copies of the booking service at half a core each and the rate limiter switched off. They describe that setup and nothing larger. The public demonstration is a single small process and was not measured.

- **The race.** 1,000 synthetic patients ask for one free half-hour at once.
- **The echo.** One booking is sent 500 times with one `Idempotency-Key`.
- **The outage.** Bookings arrive steadily while RabbitMQ is stopped and started again.

In the race drawing a dash's distance from the horizon is its place in the order of answers. Its place from left to right means nothing. The colour near the sun is only a reflection.

## The film

Pages are filmed at 60 pictures a second on a virtual clock, so the footage is as smooth as the design however busy the machine is. The long film keeps all 60, and `npm run demo:deploy` puts it on the public clinic as `/film.mp4`, because GitHub only offers it as a download. The two moving pictures on the front page play 30, because a browser has to unpack those without help. The replay in the Observatory is the site's own recording. The people are invented.
