import type { AssistantConcern, AssistantWho } from '@edu/shared';
import { HIDDEN, hidePeople } from '../../ai/domain/hide-people.js';
import { plainLetters } from '../../ai/domain/letters.js';

/** What students call a teacher and the people around one, in the letters of `plainLetters`. */
const TEAM =
  /(?<!\p{L})[وفبكل]?(?:ال|لل)?(?:مستر|مسيو|مدرس|مدرسه|مدرسي|مدرستي|مدرسين|معلم|معلمه|استاذ|استاذه|استاذي|دكتور|دكتوره|ميس|مس|مساعد|مساعده|اسيستنت|سنتر|سكرتير|سكرتيره|mr|mrs|ms|miss|mister|sir|teacher|teachers|tutor|assistant|center|centre)(?!\p{L})/u;

/** Whether the teacher, the team or one of its names comes up in a student's words. */
export const namesTeam = (text: string, names: string[]): boolean =>
  TEAM.test(plainLetters(text)) || hidePeople(text, names).includes(HIDDEN.name);

/**
 * Whether a conversation closed for danger is kept from the owner and the team (D123): when it may
 * be about them, or when somebody does harm and it is not clear who. In doubt it is kept.
 */
export function isHeld(
  concern: AssistantConcern,
  who: AssistantWho,
  teamComesUp: boolean,
): boolean {
  if (teamComesUp || who === 'TEAM' || who === 'UNCLEAR') return true;
  return who === 'NOBODY' && concern !== 'SELF_HARM';
}
