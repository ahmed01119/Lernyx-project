# Lernova — Design Inspiration & Reference Notes

Working notes collected from reference videos and examples before the UI design direction is agreed (D16: design proposals are approved before any UI work). Nothing here is a decision; items move to `docs/requirements.md` only when approved.

## How references are reviewed

1. The video is saved locally.
2. Frames are extracted (one per second) and reviewed.
3. Speech is transcribed offline (faster-whisper, `small` model, Arabic). Transcripts are machine output and may contain small errors.
4. Each video gets an entry below with three outputs:
   - **skills** worth installing (third-party skills are code-reviewed before install);
   - **takeaways** for the product or the workflow;
   - **design ideas** (shape, colour, typography, motion, layout).

## Summary

### Skills

| Skill | Source | Status | Use |
|---|---|---|---|
| frontend-design | `anthropics/skills` (official) | Installed (user level) | Distinctive, non-templated UI when building screens |
| ui-ux-pro-max | `nextlevelbuilder/ui-ux-pro-max-skill` (third party) | Reviewed, installed (user level, tests removed) | Design-system generation (colours, fonts, layout, UX rules); supports Angular and RTL (`--rtl`) |
| unslop | `heydamir/unslop` (third party, CC BY 4.0, credit Damir Sokolovsky) | Reviewed, installed (user level, with its CC BY 4.0 licence) | Audits and removes "AI look" (gradients, glows, emoji labels, uneven spacing); has dedicated Arabic/RTL rules (`references/rtl.md`). Optional scripts use local Chrome and ffmpeg only |
| canvas-design | `anthropics/skills` (official) | Not installed | Posters / static graphics; possible later for marketing material |

### Chosen direction

**Round 6** was approved on 2026-12-16 (D70, D71 in `docs/requirements.md`). It follows the V9 reference (health-tracker dashboard): grey canvas, white rounded cards, floating dark icon rail, top pill navigation, large title with inline KPI chips, a dark emphasis card and a sparing red accent. The locked font, type scale, spacing and colour tokens are in `docs/requirements.md` section 13.1. Every card must be backed by real data (D71).

Notes against the rules below: R3 is relaxed for cards (round 6 uses a very soft card shadow on the grey canvas); R10 is widened to the seven-step type scale in section 13.1.

### Design rules (confirmed with round 6)

Collected from V2, V4, V6 and V7. These are the strongest, most repeated points:

| # | Rule | From |
|---|---|---|
| R1 | **One accent colour, used rarely**, and it carries meaning (primary action, the one state that matters). No purple→blue gradients | V4, V6, V7 |
| R2 | **The number is the hero.** One primary figure large, secondary figures small; no coloured icon squares per card; never four identical cards | V4 |
| R3 | **Hairline borders by default; shadow only for things that float** (menus, dialogs, popovers) | V4, V6 |
| R4 | **Colour has semantics.** A drop is never shown green; up/down shown with a small trend line or sign, not decoration | V2, V4 |
| R5 | **No filler copy.** No "Welcome back 👋"; state the period ("1–31 Aug") instead; no emoji as labels | V4, V6 |
| R6 | **Tabular (fixed-width) numerals** and locale formatting (`Intl.NumberFormat`); one digit system per screen | V4, unslop RTL rules |
| R7 | **Design against real data**: long Arabic names, very large numbers, zero/empty first day, missing values (never `NaN%`), with a proper empty state and a next action | V2 |
| R8 | **Squint test**: blur your eyes; the primary action should be the only thing that stands out | V7 |
| R9 | **One design system** (fonts, spacing scale, colours) as the single source of truth; start from screenshots of real products we like, not from a blank prompt | V1, V6 |
| R10 | **Three text roles** only (e.g. title, body, meta) | V6 |

### Design ideas (running list)

| # | Idea | Area | From | Notes |
|---|---|---|---|---|
| I1 | Dark navy background with a single warm accent and soft glow on cards | Colour | V1 | Glow conflicts with R3; keep only the palette idea |
| I2 | Numbered cards (01, 02, 03) with a small icon chip | Shape | V1 | Could suit onboarding steps |
| I3 | Before/after slider comparison | Interaction | V1 | Marketing pages only |
| I4 | Tree with thin connecting lines | Layout | V1 | Fits course → unit → lesson outline |
| I5 | Palettes that "look expensive": brown + cream + one baby-blue accent; sage + off-white + tomato-red accent; graphite + silver + yellow accent | Colour | V7 | Two neutrals + one accent pattern; matches R1 |
| I6 | Monochrome light dashboard (white/grey, black pills for active tab) with a single red accent; KPI row with one dark "hero" card; gauge for a score | Colour / layout | V8, V9 | Close to the Notion/Apple taste noted earlier |
| I7 | **Circular reveal when switching dark/light** (View Transitions API, clip-path circle from the toggle button) | Motion | V8 | Strong fit: we ship dark + light from day one (D15) |
| I8 | Animated dial/gauge filling to its value (e.g. student progress, course completion) | Motion | V9 | GSAP in the source; can be done with CSS/Angular animations |
| I9 | Frosted, near-greyscale UI with one green accent; floating bottom pill navigation; centred page title | Layout | V10 | Bottom pill nav is interesting for the mobile app (M11) |
| I10 | Glassmorphism over a photo background | Style | V11 | **Not recommended**: weak contrast, conflicts with R1/R3 |
| I11 | Dark management dashboard with one amber/gold "hero" card, kanban and timeline (Gantt) views; **sliding pill indicator** that moves between tabs | Layout / motion | V12 | Sliding pill fits our tab bars and sidebar |

### Takeaways (running list)

| # | Takeaway | From |
|---|---|---|
| T1 | Generate a design system first and keep it as the single source of truth for every screen | V1, V6 |
| T2 | Combine skills: design system (ui-ux-pro-max) + distinctive implementation (frontend-design) + an "AI-look" audit (unslop) | V1, V6 |
| T3 | Performance checklist for the frontend: skeleton loading instead of blank screens, WebP/AVIF images, lazy-loading below the fold, no duplicate API calls, debounced search/autocomplete, optimistic UI updates, test on mobile and slow networks. Backend items (pagination, queues, N+1, Redis, indexes, selecting only needed columns) are already in sections 11 and 7 of the requirements | V3 |
| T4 | SQL injection: parameterised queries only, least-privilege DB user, input validation, WAF, periodic review. **Checked 2026-12-16:** no raw SQL built from input in `apps/api/src` (Drizzle parameters), `edu_app` role cannot drop tables (D62), Zod validation on every request, Cloudflare WAF planned for M0.7 | V5 |

## Videos

### V1: "3 Claude Skills" (Abdulrahman Fawzy, 41 s)

Three Claude skills: Frontend Design, UI/UX Pro Max and Canvas Design, and the advice to use them together.
- Frontend Design was shown turning a plain HTML page into a bold one.
- UI/UX Pro Max was shown generating a design system for a food-delivery app.
- Canvas Design was shown making a poster.

Outputs: skills table; I1–I4; T1–T2.

### V2: "The AI dashboard is sweet until real data comes" (Hamza Jilani, 85 s, no speech)

Five problems appear on an RTL dashboard once real data arrives:
1. Long names are cut off.
2. Large numbers overflow the card.
3. A badge shows green for a drop.
4. On day one there are zeros everywhere, `NaN%`, empty charts and no empty state.
5. The fix is a ready prompt: design on real data.

Outputs: R4, R7.

### V3: performance tips for vibe-coded apps (57 s)

Fifteen tips covering:
- Front end: skeletons, image formats, debounce, optimistic UI, lazy loading, parallel calls.
- Back end: duplicate calls, pagination, background jobs, N+1, Redis, indexes, selecting only the needed columns.
- Testing on mobile and slow networks.

Outputs: T3.

### V4: "5 signs your dashboard was made by AI" (Hamza Jilani, 82 s)

1. Purple→blue gradients: use one fixed colour with meaning.
2. Coloured icon squares on every card: remove them, the number is the hero.
3. Four identical cards: use one big primary figure and three small ones.
4. 16 px radius and a shadow on everything: use hairline borders, with shadow only on elements that float.
5. Filler copy ("Welcome back, Yousef 👋", "+12% from last month"): write the period, use fixed-width numbers, show a small trend line instead of a badge.

Outputs: R1–R6.

### V5: SQL injection explained (124 s)

Covers how string-built queries let an attacker log in without a password or drop tables, and the fixes: parameterised queries, ORM without raw SQL, a least-privilege DB user, validation, a WAF and code review.

Outputs: T4.

### V6: "People can tell your site was made with AI" (Ahmed Ashraf, 117 s)

The common tells are the purple gradient, look-alike cards, too many emoji, and the same font and padding everywhere. The fix is the **unslop** skill, which applies 20 rules (one accent used rarely, three text roles, quiet hairline borders, one bright element, a real product with real data) and enforces one design system and a clear CTA. Also: give the AI screenshots of real sites as references and use ready components (e.g. Tailwind).

Outputs: unslop skill; R1, R3, R9, R10.

### V7: "Website colour palettes that look expensive + the squint test" (UIUXMaestro, 27 s)

- Brown + cream is cosy; adding baby blue makes it "sold out".
- Sage + off-white is soft; adding tomato red makes it "two-hour waitlist".
- Grey + silver is boring; adding yellow puts it "on everyone's home screen".
- The trick is to squint at the site: if the only thing you can see is the button, you nailed it.

Outputs: I5, R8.

### V8–V12: dashboard showcases (Code & Chill, Code XR; no speech)

| Video | Shows |
|---|---|
| V8, retail sales dashboard | Light monochrome style with a circular-reveal dark/light theme switch, using `document.startViewTransition` with a clip-path circle |
| V9, personal health tracker | Light UI with a red accent and an animated dial |
| V10, "Tessel" design-studio workload | Frosted greyscale UI, green accent, floating bottom pill navigation |
| V11, "Glassy Dashboard V30" | Glassmorphism over a photo background |
| V12, private-credit management dashboard | Dark UI, amber hero card, kanban and Gantt views, sliding pill tab indicator |

Outputs: I6–I11.
