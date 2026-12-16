# Lernyx — Design Inspiration & Reference Notes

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
| canvas-design | `anthropics/skills` (official) | Not installed | Posters / static graphics; possible later for marketing material |

### Design ideas (running list)

| # | Idea | Area | From | Notes |
|---|---|---|---|---|
| I1 | Dark navy background with a single warm accent (orange/coral) and soft glow on cards | Colour | V1 | Video's own visual style; candidate for the dark theme |
| I2 | Numbered "cards" (01, 02, 03) with a small icon chip, tilted/stacked, that come forward on focus | Shape / motion | V1 | Could suit course units or onboarding steps |
| I3 | Before/after slider comparison | Interaction | V1 | Useful for marketing pages, not core app |
| I4 | Tree diagram connecting items with thin glowing lines | Layout | V1 | Fits course → unit → lesson outline |

### Takeaways (running list)

| # | Takeaway | From |
|---|---|---|
| T1 | Generate a design system first (colours, fonts, spacing, UX rules) and keep it as the single source of truth for every screen | V1 |
| T2 | Combine skills: design system (ui-ux-pro-max) + distinctive implementation (frontend-design) in one project | V1 |

## Videos

### V1 — "3 Claude Skills" (Abdulrahman Fawzy, Facebook Reel, 41 s)

Reviewed 2026-12-16.

**Content:** three Claude skills that improve design output:
- **Frontend Design.** Shown with a before/after: a plain HTML page turned into a bold designed page.
- **UI/UX Pro Max.** Shown with a generated design system for a food-delivery app: palette, fonts, layout, and accessibility checks such as contrast 4.5:1, visible focus and responsive breakpoints.
- **Canvas Design.** Shown with a generated poster.

**Transcript (machine, lightly corrected):**
> These skills will help you a lot. The first, Frontend Design, helps Claude build professional website interfaces with details, colours and animation instead of the usual designs. The second, UI/UX Pro Max, helps you choose the right colours, fonts and layouts for a consistent, professional user experience. The third, Canvas Design, helps you create distinctive graphics without starting from scratch. The strongest part is using all three together in one project.

**Outputs:** skills listed above; ideas I1–I4; takeaways T1–T2.
