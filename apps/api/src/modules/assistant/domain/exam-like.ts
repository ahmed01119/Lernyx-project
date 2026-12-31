import { westernDigits } from '../../ai/domain/hide-people.js';
import { plainLetters } from '../../ai/domain/letters.js';

/** Words any question has. */
const COMMON = new Set(
  plainLetters(
    `ما ماذا من هو هي هل كم كيف لماذا ليه ازاي ايه اي متى اين فين في على علي الى الي عن مع او ثم لو اذا
    ان أن كان التي الذي هذا هذه ده دي اللي يا انا عايز عايزه ممكن السؤال سؤال اجابه حل الحل احسب اذكر علل
    اشرح اختر وضح عرف the a an is are was of in on at to and or what which how why when who does do if for
    with this that it its by be can you me my please solve explain calculate find choose question answer`,
  ).split(/\s+/),
);

/** The words that say what a text asks, without what is stuck to them in Arabic. */
function wordsOf(text: string): Set<string> {
  const words = plainLetters(westernDigits(text)).match(/\p{L}+|\d+(?:\.\d+)?/gu) ?? [];
  return new Set(
    words
      .filter((w) => !COMMON.has(w))
      .map((w) => (w.length > 4 ? w.replace(/^(?:[وفبك]?ال|لل)/u, '') : w))
      .filter((w) => w.length > 1 || /\d/.test(w)),
  );
}

/**
 * Whether a message is worded like one of these questions (D122): most of a question's words are
 * in it, or most of its words are in a question. It would rather be wrong than miss one: the
 * student then gets the idea with another example. The same question in other words gets through.
 */
export function isExamLike(message: string, questions: string[]): boolean {
  const said = wordsOf(message);
  return questions.some((question) => {
    const asked = wordsOf(question);
    let shared = 0;
    for (const word of asked) if (said.has(word)) shared++;
    return (
      (shared >= 2 && shared / asked.size >= 0.7) || (shared >= 4 && shared / said.size >= 0.7)
    );
  });
}
