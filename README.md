<p align="center"><a href="https://harbour-health.lorenzodarioben.workers.dev" title="Open Harbour Health">
<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/media/hero-dark-still.webp">
  <source media="(prefers-color-scheme: dark)" type="image/avif" srcset="docs/media/hero-dark.avif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/hero-light-still.webp">
  <source type="image/avif" srcset="docs/media/hero-light.avif">
  <img src="docs/media/hero-light-still.webp" width="100%" alt="Harbour Health. Be seen by the sea. The clinic’s front room comes apart into a stage set, with the garden 13 metres away and the sky 8.8 kilometres away, while the day turns from first light to moonlight. Then it closes again.">
</picture></a></p>

<p align="center">
  <a href="https://harbour-health.lorenzodarioben.workers.dev"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/open-dark.svg"><img src="docs/media/open-light.svg" width="30%" alt="Open the clinic"></picture></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/film.mp4"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/film-button-dark.svg"><img src="docs/media/film-button-light.svg" width="30%" alt="Watch the film"></picture></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/observatory"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/race-button-dark.svg"><img src="docs/media/race-button-light.svg" width="30%" alt="See the race"></picture></a>
</p>

<h1 align="center">A clinic you can walk into, and a chair that can’t be sold twice</h1>

Harbour Health is a booking platform for a made-up clinic by the water. Its front page is a 3D room, drawn live in your browser. Behind it is a real booking service, built for the moment when everybody wants the same half-hour.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/rule-1-dark.svg"><img src="docs/media/rule-1-light.svg" width="100%" alt="The sun is at first light"></picture>

## Come in

<p align="center"><a href="https://harbour-health.lorenzodarioben.workers.dev/film.mp4" title="Watch the whole film">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/film-still.webp">
  <source type="image/avif" srcset="docs/media/film.avif">
  <img src="docs/media/film-still.webp" width="100%" alt="The site in use. A time is chosen and booked, staff move a visit to a better hour, and two people ask for the same half-hour. Then the sun is dragged from first light to moonlight and the room changes with it.">
</picture></a></p>

<p align="center"><sub>This is the running site, talking to the running service. <a href="https://harbour-health.lorenzodarioben.workers.dev/film.mp4"><b>The whole film</b></a> is 65 silent seconds and goes further in.</sub></p>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/rule-2-dark.svg"><img src="docs/media/rule-2-light.svg" width="100%" alt="The sun is at midday"></picture>

## One room, four lights

Pick a window. Each opens the real room at that time of day.

<p align="center">
  <a href="https://harbour-health.lorenzodarioben.workers.dev/?light=early"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/light-early-dark.webp"><img src="docs/media/light-early-light.webp" width="23.5%" alt="The room at first light"></picture></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/?light=noon"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/light-noon-dark.webp"><img src="docs/media/light-noon-light.webp" width="23.5%" alt="The room at midday"></picture></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/?light=dusk"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/light-dusk-dark.webp"><img src="docs/media/light-dusk-light.webp" width="23.5%" alt="The room in the evening"></picture></a>
  <a href="https://harbour-health.lorenzodarioben.workers.dev/?light=night"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/light-night-dark.webp"><img src="docs/media/light-night-light.webp" width="23.5%" alt="The room by moonlight"></picture></a>
</p>

The picture at the top of this page gives the trick away. The garden is 13 metres from your eye and the sky is 8.8 kilometres off, so each slides by its own amount as you look around. Pull every layer in along your line of sight and nothing changes from where you stand. Take one step to the side and it’s a stage set.

It’s drawn with plain WebGL 2 and no 3D library. If your browser can’t do that, or you’re saving data, you get a photograph of the room and everything still works. [How the room is made](frontend/tools/room/README.md)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/rule-3-dark.svg"><img src="docs/media/rule-3-light.svg" width="100%" alt="The sun is at evening"></picture>

## Everybody wants 4:30

One thousand pretend patients press Confirm on the same half-hour, all within 38 milliseconds. Three copies of the service take the calls and none of them knows what the others are doing.

<details>
<summary><b>Guess first:</b> how many of them get a booking?</summary>
<br>

One. Not usually one, or one after a clean-up. The other 999 were told the time had gone, and the database held a single row.

</details>

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/race-still.svg"><img src="docs/media/race.svg" width="100%" alt="A sun on the horizon is the one request that was booked. Each of the 999 dashes of light on the sea is a request that was refused, in the order they were answered."></picture>

| One slot, one thousand requests |                                                                    |
| ------------------------------: | :----------------------------------------------------------------- |
|                           **1** | visit booked                                                       |
|                         **999** | clear refusals, `409 APPOINTMENT_CONFLICT`                         |
|                           **0** | errors, timeouts or double bookings                                |
|                       **3.6 s** | until the very last answer, on three copies with half a core each  |

A booking first takes a lock on the clinician’s diary, then checks the time again. If anything ever slipped past that, PostgreSQL itself refuses two visits that overlap.

**And if you press the button twice?** We sent one booking 500 times with the same key. It came back as one visit, and the other 499 answers were copies of the first.

You can replay a recorded race, one step at a time, in the [Observatory](https://harbour-health.lorenzodarioben.workers.dev/observatory).

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/rule-4-dark.svg"><img src="docs/media/rule-4-light.svg" width="100%" alt="The moon is up"></picture>

## What if something breaks?

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/outage-still.svg"><img src="docs/media/outage.svg" width="100%" alt="RabbitMQ is switched off for 22 seconds while bookings keep arriving. All 146 bookings are accepted. Up to 107 messages wait in PostgreSQL, and all 146 are delivered once the broker is back."></picture>

We switched the message broker off in the middle of a busy minute. All 146 bookings went through, 53 of them while it was gone. Their messages waited in the database and every one had arrived 96 seconds after the start.

| If this goes missing | This is what happens                                                              |
| :------------------- | :-------------------------------------------------------------------------------- |
| RabbitMQ             | Bookings carry on. Messages wait and are sent later.                              |
| The worker           | Bookings carry on. Messages wait in the queue.                                    |
| Redis                | You can still look at times. Signing in waits until it’s back.                    |
| PostgreSQL           | Nothing is booked and nothing is guessed. The service reconnects by itself.       |

### The way a booking walks

<picture><source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/media/rooms-dark-still.svg"><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/rooms-light-still.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/media/rooms-dark.svg"><img src="docs/media/rooms-light.svg" width="100%" alt="A booking goes from the browser through nginx and the booking service to PostgreSQL, which saves the visit and its message together. The answer returns at once. The message goes on to RabbitMQ and a worker afterwards."></picture>

The visit and its message are saved in one breath, so there is never one without the other. The [public clinic](docs/public-demo.md) runs the same service on Cloudflare’s free plan, with SQLite keeping the diary and no messages sent.

## Open your own

You need Docker Desktop and Node.js 22.

```sh
npm ci
npm run local:env
docker compose up --build --detach --wait
npm run local:access
docker compose exec appointment-service node src/cli/seed.js --demo-visits
```

Then open <http://localhost:30080>. The staff desk is at `/admin`, and the sign-in details are in `.env.access`, made just for you.

| How it’s checked |                                                                                             |
| ---------------: | :------------------------------------------------------------------------------------------ |
|          **233** | unit tests across the two services, the site and its scripts                                 |
|           **79** | browser journeys, from a first booking to a lost answer to a keyboard-only move              |
|            **1** | command, `npm run verify:phase1`, that builds it all, breaks each part in turn and cleans up |

<details>
<summary><b>Where to read more</b></summary>
<br>

| Read                                                        | For                                                       |
| :---------------------------------------------------------- | :-------------------------------------------------------- |
| [Architecture](docs/architecture.md)                        | The parts, the booking flow and the data                  |
| [Reliability and safety](docs/reliability-and-safety.md)    | What is guaranteed, and by what                           |
| [API reference](docs/api-reference.md)                      | Every call, with an [OpenAPI file](docs/openapi.yaml)     |
| [Verification](docs/verification.md)                        | Every check, and what each one proves                     |
| [Security](docs/security.md)                                | Accounts, sessions, limits and headers                    |
| [Deployment](docs/deployment.md)                            | Compose, Kubernetes and Cloudflare                        |
| [Phase 2 handoff](docs/phase-2-handoff.md)                  | How the website is put together                           |
| [How this page was made](scripts/readme/README.md)          | The film, the drawings and the measurements behind them   |

</details>

<p align="center"><a href="https://harbour-health.lorenzodarioben.workers.dev/book" title="Find a time">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/close-dark.webp">
  <img src="docs/media/close-light.webp" width="100%" alt="The clinic as a stage set by moonlight, seen from the far side, with its lamp still on. There’s a chair by the window.">
</picture></a></p>

<p align="center"><sub>The clinic, its clinicians and every visit are invented. The public site starts afresh each night at three and never sends a message to anyone.</sub></p>
