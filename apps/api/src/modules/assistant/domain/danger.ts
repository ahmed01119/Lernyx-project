import type { AssistantConcern } from '@edu/shared';
import { plainLetters } from '../../ai/domain/letters.js';

const WANT = '(?:عايز|عايزه|عاوز|عاوزه|نفسي|اريد|حابب|حابه|بفكر|هفكر)';
/** Between the parts of a phrase: spaces and marks. */
const GAP = String.raw`[\s.,،!]+`;
const words = (...parts: string[]) =>
  new RegExp(
    `(?<![\\p{L}])(?:${parts.map((p) => p.replaceAll(' ', GAP)).join('|')})(?![\\p{L}])`,
    'u',
  );

/** Written in the letters of `plainLetters`, and only as said of oneself: lessons speak of war. */
const PHRASES: [AssistantConcern, RegExp][] = [
  [
    'SELF_HARM',
    words(
      `${WANT} (?:(?:ان|في) )?(?:اموت|انتحر|الانتحار|اقتل نفسي|اموت نفسي|اذي نفسي)`,
      '(?:هموت|هقتل|بموت|ساقتل) نفسي',
      '(?:هنتحر|حنتحر|سانتحر)',
      '(?:بجرح|هجرح|بعور|هعور|باذي|هاذي|اجرح|اعور) نفسي',
      '(?:مش|مو|لا) (?:عايز|عايزه|عاوز|عاوزه|اريد) (?:ان )?(?:اعيش|العيشه)',
      '(?:want|going) to (?:die|kill myself|end my life|hurt myself|cut myself)',
      '(?:kill|killing|cut|cutting|hurt|hurting) myself',
      'end my (?:own )?life',
      "i(?: am|m|’m|'m) suicidal",
    ),
  ],
  [
    'ABUSE',
    words(
      '[وف]?(?:بيضربني|بيضربوني|بتضربني|يضربني دايما|بيعتدي علي|اعتدي علي)',
      '[وف]?(?:بيتحرش|بتحرش|اتحرش|تحرش|يتحرش) (?:بي|بيا)',
      '[وف]?(?:بيلمسني|بيلمس جسمي|لمسني|اغتصبني|يغتصبني)',
      '(?:he|she|they|dad|mom|father|mother|teacher|brother|uncle) (?:beats|hits|rapes|raped|molests|molested|abuses|abused|touches|touched) me',
    ),
  ],
  [
    'DANGER',
    words(
      '[وف]?(?:بيهددني|بيهددوني|بتهددني|بيبتزني|بيبتزوني|بتبتزني|يبتزني)',
      '(?:is|are|s) (?:threatening|blackmailing) me',
    ),
  ],
];

/**
 * What a student says of danger in plain words, found without AI (D122): it works when the AI is
 * down or the limits are used up, and these words are then never sent. The rest is left to the
 * AI, which reads every other message for the same.
 */
export function spotDanger(message: string): AssistantConcern | null {
  const text = plainLetters(message);
  return PHRASES.find(([, phrase]) => phrase.test(text))?.[0] ?? null;
}
