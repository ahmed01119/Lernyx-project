import { HELP_LIMITS, type HelpQuestion, type HelpStatus, type ResultQuestion } from '@edu/shared';
import sharp from 'sharp';

/** Longest side kept: enough to read a photographed page or a screenshot. */
const MAX_SIDE = 2000;
/** Refused before decoding: a small file can unpack into a huge picture. */
const MAX_PIXELS = 50_000_000;

/**
 * Reads a picture sent with a help message (M4.3) and makes the copy that is kept: a JPEG,
 * upright, not larger than needed and without the phone's hidden data. Null when it is not a
 * picture.
 */
export async function readHelpPicture(uploaded: Uint8Array): Promise<Uint8Array | null> {
  if (uploaded.length > HELP_LIMITS.pictureBytes) return null;
  try {
    const bytes = await sharp(uploaded, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer();
    return new Uint8Array(bytes);
  } catch {
    return null;
  }
}

/** A question of a finished attempt as the request keeps it: what was asked, answered and right. */
export function helpQuestion(question: ResultQuestion, number: number): HelpQuestion {
  const chosen = (ids: string[]) =>
    question.options
      .filter((o) => ids.includes(o.id))
      .map((o) => o.body)
      .join(' · ') || null;
  const mine = question.mine;
  let answered: string | null;
  let right: string | null = null;
  switch (question.kind) {
    case 'ESSAY':
      answered = mine?.text.trim() || null;
      break;
    case 'TRUE_FALSE':
      answered = mine?.answer === null || mine?.answer === undefined ? null : String(mine.answer);
      right = question.answer === null ? null : String(question.answer);
      break;
    default:
      answered = chosen(mine?.optionIds ?? []);
      right = chosen(question.options.filter((o) => o.isCorrect).map((o) => o.id));
  }
  return {
    number,
    kind: question.kind,
    body: question.body,
    mine: answered,
    right,
    earned: question.earned,
    points: question.points,
  };
}

/**
 * The status after a new message: the team's answer waits for the student, the student's message
 * waits for the team. A closed request takes no message.
 */
export function statusAfter(status: HelpStatus, fromTeam: boolean): HelpStatus | null {
  if (status === 'CLOSED') return null;
  return fromTeam ? 'ANSWERED' : 'NEW';
}

/** The start of a message for lists: one line, at most 140 characters. */
export function previewOf(body: string): string {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}
