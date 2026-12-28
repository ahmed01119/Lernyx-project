import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon } from '../../shared/ui/icon';
import type { SpotlightLook } from './feature-catalogue';

/**
 * The moving picture beside a main feature on the landing page, one look per feature. Abstract
 * shapes only, no invented names or figures (D71); colours follow light/dark, and motion stops
 * under prefers-reduced-motion (styles.css).
 */
@Component({
  selector: 'app-spotlight-visual',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { 'aria-hidden': 'true', class: 'block' },
  styles: `
    @keyframes sv-drift {
      0%,
      100% {
        transform: translate(0, 0);
      }
      33% {
        transform: translate(38%, 55%);
      }
      66% {
        transform: translate(-10%, 120%);
      }
    }
    @keyframes sv-in {
      0%,
      15% {
        opacity: 0;
        transform: translateY(-14px) scale(0.96);
      }
      28%,
      85% {
        opacity: 1;
        transform: none;
      }
      100% {
        opacity: 0;
      }
    }
    @keyframes sv-pulse {
      50% {
        box-shadow: 0 0 0 10px rgb(229 56 59 / 0);
      }
    }
    /* A coin rubs the silver strip away, the code shows, then the lock opens. */
    @keyframes sv-scratch {
      0%,
      12% {
        clip-path: inset(0 0 0 0);
      }
      50%,
      92% {
        clip-path: inset(0 0 0 100%);
      }
      100% {
        clip-path: inset(0 0 0 0);
      }
    }
    @keyframes sv-coin {
      0%,
      12% {
        left: 0;
        transform: translate(-50%, 0) rotate(0);
        opacity: 1;
      }
      20% {
        transform: translate(-50%, -9px) rotate(-14deg);
      }
      28% {
        transform: translate(-50%, 9px) rotate(12deg);
      }
      36% {
        transform: translate(-50%, -9px) rotate(-14deg);
      }
      44% {
        transform: translate(-50%, 9px) rotate(12deg);
      }
      50% {
        left: 100%;
        transform: translate(-50%, 0) rotate(0);
        opacity: 1;
      }
      58%,
      100% {
        left: 100%;
        transform: translate(-50%, -22px);
        opacity: 0;
      }
    }
    @keyframes sv-open {
      0%,
      52% {
        opacity: 0;
        transform: translateY(16px) scale(0.92);
      }
      62%,
      92% {
        opacity: 1;
        transform: none;
      }
      100% {
        opacity: 0;
      }
    }
    /* A receipt comes out of the slot, a line runs over it, then the stamp lands. */
    @keyframes sv-feed {
      0%,
      6% {
        transform: translateY(-96%);
      }
      18% {
        transform: translateY(-62%);
      }
      24% {
        transform: translateY(-62%);
      }
      40%,
      94% {
        transform: none;
      }
      100% {
        transform: translateY(-96%);
      }
    }
    @keyframes sv-read {
      0%,
      42% {
        opacity: 0;
        top: 6%;
      }
      45% {
        opacity: 1;
      }
      62% {
        opacity: 1;
        top: 92%;
      }
      65%,
      100% {
        opacity: 0;
        top: 92%;
      }
    }
    @keyframes sv-stamp {
      0%,
      66% {
        opacity: 0;
        transform: rotate(-14deg) scale(1.9);
      }
      72%,
      92% {
        opacity: 1;
        transform: rotate(-14deg) scale(1);
      }
      100% {
        opacity: 0;
        transform: rotate(-14deg) scale(1);
      }
    }
    .sv-slip {
      animation: sv-feed 8s var(--ease-lx) infinite;
      clip-path: polygon(
        0 0,
        100% 0,
        100% 96%,
        93% 100%,
        86% 96%,
        79% 100%,
        72% 96%,
        65% 100%,
        58% 96%,
        51% 100%,
        44% 96%,
        37% 100%,
        30% 96%,
        23% 100%,
        16% 96%,
        8% 100%,
        0 96%
      );
    }
    .sv-read {
      animation: sv-read 8s linear infinite;
    }
    .sv-stamp {
      animation: sv-stamp 8s var(--ease-lx) infinite;
      transform: rotate(-14deg);
    }
    .sv-slot {
      transition: transform 600ms var(--ease-lx);
    }
    :host-context(.group:hover) .sv-slot {
      transform: translateY(-6px);
    }
    /* Standing still: the receipt is out and stamped. */
    @media (prefers-reduced-motion: reduce) {
      .sv-slip,
      .sv-stamp {
        animation: none !important;
      }
      .sv-read {
        animation: none !important;
        opacity: 0;
      }
    }
    /* A page of an open book turns over its spine, again and again. */
    @keyframes sv-turn {
      0%,
      18% {
        transform: rotateY(0);
      }
      52%,
      88% {
        transform: rotateY(-180deg);
        opacity: 1;
      }
      100% {
        transform: rotateY(-180deg);
        opacity: 0;
      }
    }
    @keyframes sv-ribbon {
      0%,
      52% {
        transform: scaleY(0.35);
      }
      66%,
      100% {
        transform: none;
      }
    }
    /* Five stars light up one after the other, then the written ratings slide in under them. */
    @keyframes sv-light {
      0%,
      6% {
        opacity: 0;
        transform: var(--from);
      }
      14%,
      90% {
        opacity: 1;
        transform: none;
      }
      100% {
        opacity: 0;
      }
    }
    .sv-light {
      --from: scale(0.4) rotate(-40deg);
      transform-origin: center;
      animation: sv-light 8s var(--ease-lx) calc(var(--n) * 260ms) infinite backwards;
    }
    .sv-note {
      --from: translateY(26px);
    }
    @media (prefers-reduced-motion: reduce) {
      .sv-light {
        animation: none !important;
      }
    }
    .sv-stage {
      perspective: 1400px;
      transition: transform 600ms var(--ease-lx);
    }
    :host-context(.group:hover) .sv-stage {
      transform: rotate(-1.5deg) translateY(-6px);
    }
    .sv-leaf {
      transform-origin: left center;
      transform-style: preserve-3d;
      animation: sv-turn 7s var(--ease-lx) infinite;
    }
    .sv-face {
      backface-visibility: hidden;
    }
    .sv-back {
      transform: rotateY(180deg);
    }
    .sv-ribbon {
      transform-origin: top;
      animation: sv-ribbon 7s var(--ease-lx) infinite;
    }
    /* Standing still: open, with the page on its right side. */
    @media (prefers-reduced-motion: reduce) {
      .sv-leaf,
      .sv-ribbon {
        animation: none !important;
      }
    }
    .sv-silver {
      background: repeating-linear-gradient(115deg, #b9bcbc 0 7px, #cfd2d2 7px 14px);
      animation: sv-scratch 7s linear infinite;
    }
    .sv-coin {
      animation: sv-coin 7s linear infinite;
    }
    .sv-open {
      animation: sv-open 7s var(--ease-lx) infinite;
    }
    .sv-card {
      transition: transform 600ms var(--ease-lx);
      transform: rotate(-4deg);
    }
    :host-context(.group:hover) .sv-card {
      transform: rotate(0) translateY(-6px);
    }
    /* Standing still: the strip is half scratched and the course is open. */
    @media (prefers-reduced-motion: reduce) {
      .sv-silver {
        animation: none !important;
        clip-path: inset(0 0 0 55%);
      }
      .sv-coin {
        animation: none !important;
        left: 55%;
        transform: translate(-50%, 0);
      }
      .sv-open {
        animation: none !important;
      }
    }
    /* Three teachers' platforms take turns in one window. */
    @keyframes sv-skin {
      0% {
        opacity: 0;
      }
      4%,
      30% {
        opacity: 1;
      }
      36%,
      100% {
        opacity: 0;
      }
    }
    .sv-skin {
      animation: sv-skin 9s var(--ease-lx) infinite backwards;
      animation-delay: calc(var(--n) * 3s);
    }
    .sv-window {
      transition: transform 600ms var(--ease-lx);
    }
    :host-context(.group:hover) .sv-window {
      transform: translateY(-6px);
    }
    @media (prefers-reduced-motion: reduce) {
      .sv-skin {
        animation: none !important;
        opacity: 0;
      }
      .sv-skin-0 {
        opacity: 1;
      }
    }
    .sv-book {
      transition: transform 600ms var(--ease-lx);
    }
    :host-context(.group:hover) .sv-book-1 {
      transform: translateX(-56%) rotate(-12deg);
    }
    :host-context(.group:hover) .sv-book-3 {
      transform: translateX(56%) rotate(12deg);
    }
    :host-context(.group:hover) .sv-book-2 {
      transform: translateY(-10px);
    }
    /* An answer sheet: one bubble per row fills in, a tick follows, while the clock ring drains. */
    @keyframes sv-bubble {
      0%,
      4% {
        transform: scale(0);
      }
      10%,
      88% {
        transform: none;
      }
      96%,
      100% {
        transform: scale(0);
      }
    }
    @keyframes sv-drain {
      from {
        stroke-dashoffset: 0;
      }
      to {
        stroke-dashoffset: 100;
      }
    }
    .sv-bubble {
      transform-origin: center;
      animation: sv-bubble 8s var(--ease-lx) calc(var(--n) * 700ms) infinite backwards;
    }
    .sv-drain {
      animation: sv-drain 8s linear infinite;
    }
    .sv-sheet {
      transition: transform 600ms var(--ease-lx);
      transform: rotate(2deg);
    }
    :host-context(.group:hover) .sv-sheet {
      transform: rotate(0) translateY(-6px);
    }
    /* Standing still: every row answered, the ring a third gone. */
    @media (prefers-reduced-motion: reduce) {
      .sv-bubble,
      .sv-drain {
        animation: none !important;
      }
      .sv-drain {
        stroke-dashoffset: 33;
      }
    }
  `,
  template: `
    @switch (look()) {
      @case ('player') {
        <!-- A lesson playing: progress fills, the student's mark drifts over the picture. -->
        <div class="relative mx-auto w-full max-w-[460px]">
          <div
            class="relative aspect-video overflow-hidden rounded-[20px] bg-white/[0.07] ring-1 ring-white/10"
          >
            <span
              class="absolute start-[8%] top-[12%] rounded-full bg-white/15 px-3 py-1 animate-[sv-drift_14s_ease-in-out_infinite]"
            >
              <span class="block h-1.5 w-16 rounded-full bg-white/50"></span>
            </span>
            <span
              class="absolute inset-0 m-auto flex size-16 items-center justify-center rounded-full bg-accent text-white shadow-[0_0_0_0_rgba(229,56,59,0.5)] animate-[sv-pulse_2.4s_ease-out_infinite]"
            >
              <app-icon name="play" [size]="24" />
            </span>
            <div class="absolute inset-x-4 bottom-4 flex items-center gap-3">
              <app-icon name="pause" [size]="14" class="text-white/70" />
              <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
                <span
                  class="block h-full w-full origin-left rounded-full bg-accent animate-[lx-fill_6s_linear_infinite] rtl:origin-right"
                ></span>
              </span>
              <app-icon name="expand" [size]="14" class="text-white/70" />
            </div>
          </div>
          <div
            class="absolute -bottom-6 end-[-4%] flex w-[52%] items-center gap-3 rounded-[16px] bg-white p-3 text-ink shadow-[0_18px_40px_rgba(0,0,0,0.35)] animate-[lx-float_6s_ease-in-out_infinite]"
          >
            <span
              class="flex size-9 flex-none items-center justify-center rounded-full bg-positive-soft text-positive"
            >
              <app-icon name="check" [size]="16" />
            </span>
            <span class="flex flex-1 flex-col gap-1.5">
              <span class="block h-1.5 w-3/4 rounded-full bg-black/20"></span>
              <span class="block h-1.5 overflow-hidden rounded-full bg-black/10">
                <span class="block h-full w-[90%] rounded-full bg-positive"></span>
              </span>
            </span>
          </div>
        </div>
      }
      @case ('page') {
        <!-- A teacher's page: photo and name, course cards, the WhatsApp button. -->
        <div
          class="mx-auto w-full max-w-[440px] rounded-[22px] bg-card p-5 shadow-card ring-1 ring-line transition-transform duration-500 group-hover:-rotate-1"
        >
          <div class="flex items-center gap-3">
            <span class="size-12 rounded-full bg-accent-soft ring-4 ring-card"></span>
            <span class="flex flex-1 flex-col gap-2">
              <span class="block h-2.5 w-1/2 rounded-full bg-fg/25"></span>
              <span class="block h-2 w-3/4 rounded-full bg-fg/10"></span>
            </span>
            <span class="rounded-full bg-row px-2.5 py-1 text-tag text-muted" dir="ltr"
              >lernyx.app/t/…</span
            >
          </div>
          <div class="mt-5 grid grid-cols-2 gap-3">
            @for (c of [0, 1, 2, 3]; track c) {
              <span
                class="flex flex-col gap-2 rounded-[14px] bg-row p-2.5 animate-[lx-rise_600ms_var(--ease-lx)_both]"
                [style.animation-delay.ms]="c * 140"
              >
                <span
                  class="block aspect-[16/9] rounded-[10px]"
                  [class]="c % 2 ? 'bg-ink/80' : 'bg-accent/80'"
                ></span>
                <span class="block h-1.5 w-4/5 rounded-full bg-fg/20"></span>
              </span>
            }
          </div>
          <span
            class="mt-4 flex items-center justify-center gap-2 rounded-full bg-positive py-2.5 text-white animate-[lx-float_5s_ease-in-out_infinite]"
          >
            <app-icon name="chat" [size]="16" />
            <span class="block h-1.5 w-20 rounded-full bg-white/70"></span>
          </span>
        </div>
      }
      @case ('roster') {
        <!-- The students list: a new row slides in on top, each with its last day. -->
        <div class="mx-auto flex w-full max-w-[440px] flex-col gap-2.5">
          <div
            class="flex items-center gap-3 rounded-[16px] bg-ink p-3.5 text-on-ink shadow-card animate-[sv-in_5s_var(--ease-lx)_infinite]"
          >
            <span
              class="flex size-9 flex-none items-center justify-center rounded-full bg-accent text-white"
            >
              <app-icon name="plus" [size]="16" />
            </span>
            <span class="block h-2 flex-1 rounded-full bg-white/40"></span>
            <span class="rounded-full bg-white/15 px-2.5 py-1">
              <span class="block h-1.5 w-10 rounded-full bg-white/60"></span>
            </span>
          </div>
          @for (r of [0, 1, 2]; track r) {
            <div
              class="flex items-center gap-3 rounded-[16px] bg-card p-3.5 shadow-card transition-transform duration-300 hover:-translate-y-1"
            >
              <span class="size-9 flex-none rounded-full bg-row"></span>
              <span class="flex flex-1 flex-col gap-1.5">
                <span class="block h-2 rounded-full bg-fg/20" [style.width.%]="70 - r * 12"></span>
                <span class="block h-1.5 w-1/3 rounded-full bg-fg/10"></span>
              </span>
              <span
                class="flex items-center gap-1 rounded-full px-2.5 py-1 text-tag"
                [class]="r === 2 ? 'bg-row text-muted' : 'bg-positive-soft text-positive'"
              >
                <app-icon [name]="r === 2 ? 'clock' : 'unlock'" [size]="12" />
                <span class="block h-1.5 w-8 rounded-full bg-current opacity-50"></span>
              </span>
            </div>
          }
        </div>
      }
      @case ('card') {
        <!-- A prepaid card scratched open: the code shows and the course unlocks. -->
        <div class="relative mx-auto w-full max-w-[400px] pb-12" dir="ltr">
          <div
            class="sv-card relative flex flex-col gap-5 rounded-[20px] bg-white p-5 shadow-[0_24px_48px_rgba(0,0,0,0.35)]"
          >
            <span class="flex items-center gap-3">
              <span
                class="flex size-10 flex-none items-center justify-center rounded-full bg-accent text-white"
              >
                <app-icon name="ticket" [size]="18" />
              </span>
              <span class="flex flex-1 flex-col gap-1.5">
                <span class="block h-2 w-3/5 rounded-full bg-black/25"></span>
                <span class="block h-1.5 w-2/5 rounded-full bg-black/12"></span>
              </span>
            </span>
            <span class="relative block h-14 rounded-[12px] bg-[#f4f4f2]">
              <span class="absolute inset-0 flex items-center justify-center gap-4">
                @for (g of [0, 1, 2]; track g) {
                  <span class="flex gap-1.5">
                    @for (d of [0, 1, 2, 3]; track d) {
                      <span
                        class="block h-4 w-2.5 rounded-[3px]"
                        [class]="(g + d) % 3 ? 'bg-[#1d1f1f]' : 'bg-accent'"
                      ></span>
                    }
                  </span>
                }
              </span>
              <span class="sv-silver absolute inset-0 rounded-[12px]"></span>
              <span
                class="sv-coin absolute top-1/2 -mt-5 size-10 rounded-full bg-[#111212] shadow-[0_8px_16px_rgba(0,0,0,0.3)] ring-4 ring-[#3b3d3d] ring-inset"
              ></span>
            </span>
            <span class="flex items-end justify-between gap-4">
              <span class="flex flex-1 flex-col gap-1.5">
                <span class="block h-1.5 w-4/5 rounded-full bg-black/12"></span>
                <span class="block h-1.5 w-1/2 rounded-full bg-black/12"></span>
              </span>
              <span class="grid grid-cols-5 gap-[3px]">
                @for (q of qr; track $index) {
                  <span class="size-[7px] rounded-[1px]" [class]="q ? 'bg-[#111212]' : ''"></span>
                }
              </span>
            </span>
          </div>
          <span
            class="sv-open absolute end-2 bottom-0 flex items-center gap-3 rounded-full bg-[#111212] py-2.5 ps-2.5 pe-5 text-white shadow-[0_18px_36px_rgba(0,0,0,0.35)]"
          >
            <span class="flex size-9 items-center justify-center rounded-full bg-positive">
              <app-icon name="unlock" [size]="16" />
            </span>
            <span class="block h-1.5 w-20 rounded-full bg-white/60"></span>
          </span>
        </div>
      }
      @case ('slip') {
        <!-- A transfer receipt that is read, then accepted. -->
        <div class="sv-slot relative mx-auto w-full max-w-[340px]" dir="ltr">
          <span
            class="relative z-10 block h-7 rounded-full bg-[#1d1f1f] shadow-[0_14px_30px_rgba(0,0,0,0.35)]"
          >
            <span class="absolute inset-x-6 top-3 block h-1 rounded-full bg-black/60"></span>
          </span>
          <div class="-mt-3.5 h-[320px] overflow-hidden px-9">
            <div class="sv-slip relative flex h-[300px] flex-col gap-5 bg-white px-6 pt-10 pb-8">
              <span class="flex items-center gap-3">
                <span
                  class="flex size-10 flex-none items-center justify-center rounded-full bg-accent text-white"
                >
                  <app-icon name="wallet" [size]="18" />
                </span>
                <span class="flex flex-1 flex-col gap-1.5">
                  <span class="block h-2 w-3/4 rounded-full bg-black/25"></span>
                  <span class="block h-1.5 w-1/2 rounded-full bg-black/12"></span>
                </span>
              </span>
              <span class="block h-5 w-2/5 rounded-full bg-[#111212]"></span>
              @for (w of ['w-2/3', 'w-1/2', 'w-3/5']; track w) {
                <span class="flex items-center justify-between gap-6">
                  <span class="block h-1.5 w-14 rounded-full bg-black/12"></span>
                  <span class="flex flex-1 justify-end"
                    ><span class="block h-1.5 rounded-full bg-black/30" [class]="w"></span
                  ></span>
                </span>
              }
              <span class="sv-read absolute inset-x-3 h-0.5 rounded-full bg-positive"></span>
              <span
                class="sv-stamp absolute end-5 bottom-9 flex size-20 items-center justify-center rounded-full border-4 border-positive text-positive"
              >
                <app-icon name="check" [size]="38" [stroke]="2.6" />
              </span>
            </div>
          </div>
        </div>
      }
      @case ('stars') {
        <!-- Stars light up; notes from students, and one answer, come in under them. -->
        <div class="mx-auto flex w-full max-w-[420px] flex-col items-center gap-7 py-2">
          <span class="flex gap-2" dir="ltr">
            @for (n of [0, 1, 2, 3, 4]; track n) {
              <svg viewBox="0 0 24 24" class="w-[clamp(44px,13vw,64px)]">
                <path [attr.d]="starShape" fill="var(--lx-card)" />
                <path
                  [attr.d]="starShape"
                  fill="var(--lx-star)"
                  class="sv-light [transform-box:fill-box]"
                  [style.--n]="n"
                />
              </svg>
            }
          </span>
          <div class="flex w-full flex-col gap-3">
            @for (n of [0, 1, 2]; track n) {
              <span class="sv-light sv-note block" [style.--n]="n + 6">
                <span
                  class="flex transition-transform duration-500 ease-lx group-hover:-translate-y-1.5 items-center gap-3 rounded-[18px] p-4"
                  [class]="
                    n === 1 ? 'ms-10 bg-ink text-on-ink' : 'me-10 bg-card text-fg'
                  "
                  [style.transition-delay.ms]="n * 60"
                >
                  <span class="size-9 flex-none rounded-full bg-current opacity-25"></span>
                  <span class="flex flex-1 flex-col gap-2">
                    <span
                      class="block h-1.5 rounded-full bg-current opacity-70"
                      [style.width.%]="[82, 64, 90][n]"
                    ></span>
                    <span
                      class="block h-1.5 rounded-full bg-current opacity-35"
                      [style.width.%]="[56, 80, 48][n]"
                    ></span>
                  </span>
                </span>
              </span>
            }
          </div>
        </div>
      }
      @case ('sheet') {
        <!-- An answer sheet: bubbles fill in row by row under a clock ring that drains. -->
        <div
          class="sv-sheet mx-auto flex w-full max-w-[400px] flex-col gap-4 rounded-[22px] bg-white/[0.06] p-6 ring-1 ring-white/10"
        >
          <div class="flex items-center gap-3">
            <span class="flex flex-1 flex-col gap-2">
              <span class="block h-2 w-[62%] rounded-full bg-white/60"></span>
              <span class="block h-1.5 w-[38%] rounded-full bg-white/25"></span>
            </span>
            <svg viewBox="0 0 40 40" class="size-14 -rotate-90">
              <circle
                cx="20"
                cy="20"
                r="15.9"
                fill="none"
                stroke="rgb(255 255 255 / 0.12)"
                stroke-width="4"
              />
              <circle
                cx="20"
                cy="20"
                r="15.9"
                fill="none"
                stroke="var(--lx-accent)"
                stroke-width="4"
                stroke-linecap="round"
                pathLength="100"
                stroke-dasharray="100"
                class="sv-drain"
              />
            </svg>
          </div>
          @for (row of sheet; track $index; let r = $index) {
            <div class="flex items-center gap-3 border-t border-white/10 pt-3" dir="ltr">
              <span class="block h-1.5 w-6 flex-none rounded-full bg-white/30"></span>
              <span class="flex flex-1 justify-between gap-2">
                @for (b of [0, 1, 2, 3]; track b) {
                  <span
                    class="relative grid size-[clamp(26px,7vw,34px)] place-items-center rounded-full ring-2 ring-white/25"
                  >
                    @if (b === row) {
                      <span
                        class="sv-bubble absolute inset-[3px] rounded-full bg-accent"
                        [style.--n]="r"
                      ></span>
                    }
                  </span>
                }
              </span>
              <span
                class="sv-bubble grid size-6 flex-none place-items-center rounded-full bg-white text-[#1d1f1f]"
                [style.--n]="r + 0.5"
              >
                <app-icon name="check" [size]="14" [stroke]="2.8" />
              </span>
            </div>
          }
        </div>
      }
      @case ('leaf') {
        <!-- An open book whose page turns; a name is printed faintly across it. -->
        <div class="sv-stage relative mx-auto w-full max-w-[460px]" dir="ltr">
          <div
            class="relative flex aspect-[4/3] rounded-[14px] bg-accent p-2.5 shadow-[0_26px_50px_rgba(60,40,10,0.3)]"
          >
            <div class="relative flex flex-1">
              @for (side of [0, 1]; track side) {
                <span
                  class="flex flex-1 flex-col justify-between bg-white p-6"
                  [class]="side ? 'rounded-r-[8px]' : 'rounded-l-[8px]'"
                >
                  @for (w of lines; track $index) {
                    <span class="block h-1.5 rounded-full bg-black/12" [style.width.%]="w"></span>
                  }
                </span>
              }
              <span class="sv-leaf absolute inset-y-0 left-1/2 block w-1/2">
                @for (face of ['', 'sv-back']; track face) {
                  <span
                    class="sv-face absolute inset-0 flex flex-col justify-between overflow-hidden bg-white p-6"
                    [class]="face ? face + ' rounded-l-[8px]' : 'rounded-r-[8px]'"
                  >
                    <span class="mb-1 block h-3 w-1/2 rounded-full bg-[#1d1f1f]"></span>
                    @for (w of lines; track $index) {
                      <span class="block h-1.5 rounded-full bg-black/15" [style.width.%]="w"></span>
                    }
                    <span
                      class="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 -rotate-[28deg] gap-2"
                    >
                      <span class="block h-3 w-20 rounded-full bg-accent/25"></span>
                      <span class="block h-3 w-9 rounded-full bg-accent/25"></span>
                    </span>
                  </span>
                }
              </span>
              <span
                class="absolute inset-y-0 left-1/2 w-8 -translate-x-1/2 bg-linear-to-r from-transparent via-black/15 to-transparent"
              ></span>
            </div>
          </div>
          <!-- The place is kept. -->
          <span
            class="sv-ribbon absolute top-0 right-[14%] block h-24 w-6 bg-[#1d1f1f] [clip-path:polygon(0_0,100%_0,100%_100%,50%_84%,0_100%)]"
          ></span>
        </div>
      }
      @case ('skins') {
        <!-- One window, three teachers: each comes with their own logo, colour and address. -->
        <div
          class="sv-window relative mx-auto w-full max-w-[440px] overflow-hidden rounded-[16px] bg-white shadow-[0_26px_50px_rgba(0,0,0,0.12)]"
          dir="ltr"
        >
          <div class="flex items-center gap-3 border-b border-black/8 px-4 py-3">
            <span class="flex gap-1.5">
              @for (d of [0, 1, 2]; track d) {
                <span class="size-2.5 rounded-full bg-black/12"></span>
              }
            </span>
            <span class="relative flex h-7 flex-1 items-center gap-2 rounded-full bg-black/5 px-3">
              <span class="relative block h-2 w-16">
                @for (c of skins; track c; let n = $index) {
                  <span
                    class="sv-skin absolute inset-0 rounded-full"
                    [class]="'sv-skin-' + n"
                    [style.--n]="n"
                    [style.background]="c"
                  ></span>
                }
              </span>
              <span class="block h-2 w-20 rounded-full bg-black/15"></span>
            </span>
          </div>
          <div class="relative h-[250px]">
            @for (c of skins; track c; let n = $index) {
              <div
                class="sv-skin absolute inset-0 flex flex-col gap-4 p-5"
                [class]="'sv-skin-' + n"
                [style.--n]="n"
              >
                <div class="flex items-center justify-between">
                  <span class="flex items-center gap-2.5">
                    <span
                      class="flex size-9 items-center justify-center rounded-[10px]"
                      [style.background]="c"
                    >
                      <span class="block size-3.5 rounded-full bg-white/85"></span>
                    </span>
                    <span class="block h-2.5 w-24 rounded-full bg-black/70"></span>
                  </span>
                  <span class="block h-7 w-16 rounded-full" [style.background]="c"></span>
                </div>
                <div class="grid flex-1 grid-cols-2 gap-3">
                  @for (k of [0, 1]; track k) {
                    <span class="flex flex-col gap-2 rounded-[12px] bg-black/4 p-3">
                      <span
                        class="block flex-1 rounded-[8px] opacity-20"
                        [style.background]="c"
                      ></span>
                      <span class="block h-2 w-3/4 rounded-full bg-black/55"></span>
                      <span class="flex items-center justify-between">
                        <span class="block h-1.5 w-1/3 rounded-full bg-black/20"></span>
                        <span class="block h-1.5 w-1/4 rounded-full" [style.background]="c"></span>
                      </span>
                    </span>
                  }
                </div>
                <span class="mx-auto block h-1.5 w-24 rounded-full bg-black/10"></span>
              </div>
            }
          </div>
        </div>
      }
      @case ('shelf') {
        <!-- Three covers that fan out on hover, and a first page open beside them. -->
        <div class="relative mx-auto flex h-[260px] w-full max-w-[420px] items-end justify-center">
          @for (b of [1, 2, 3]; track b) {
            <span
              class="sv-book absolute bottom-4 flex aspect-[3/4] w-[38%] flex-col justify-end gap-2 rounded-[10px] p-4 shadow-[0_18px_36px_rgba(0,0,0,0.18)]"
              [class]="
                'sv-book-' +
                b +
                (b === 1 ? ' bg-ink' : b === 2 ? ' z-10 bg-accent' : ' bg-accent-deep')
              "
              [style.transform]="b === 2 ? null : 'translateX(' + (b === 1 ? -22 : 22) + '%)'"
            >
              <span class="block h-2 w-3/4 rounded-full bg-white/60"></span>
              <span class="block h-1.5 w-1/2 rounded-full bg-white/35"></span>
            </span>
          }
          <span
            class="absolute end-0 top-2 z-20 flex w-[34%] flex-col gap-1.5 rounded-[10px] bg-card p-3 shadow-card ring-1 ring-line animate-[lx-float_7s_ease-in-out_infinite]"
          >
            @for (l of [90, 75, 85, 60, 80]; track $index) {
              <span class="block h-1 rounded-full bg-fg/15" [style.width.%]="l"></span>
            }
          </span>
        </div>
      }
    }
  `,
})
export class SpotlightVisual {
  readonly look = input.required<SpotlightLook>();
  protected readonly starShape =
    'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45 6.2 20.5l1.1-6.45-4.7-4.6 6.5-.95z';
  /** Three of the colours a teacher can pick for their platform (PLATFORM_COLORS). */
  // Three teachers' colours, from the palette: accent, ink and the positive green.
  protected readonly skins = ['var(--lx-accent)', '#1d1f1f', 'var(--lx-positive)'];
  /** Which bubble each row of the answer sheet fills. */
  protected readonly sheet = [1, 3, 0, 2, 1];
  /** Widths of the lines on a page, in percent. */
  protected readonly lines = [92, 78, 88, 64, 84, 70, 90, 76, 86, 52];
  /** A pattern that reads as a QR square; it leads nowhere. */
  protected readonly qr = [
    1, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0, 1, 1,
  ];
}
