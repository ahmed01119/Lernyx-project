/** Where students are about 15 and older, by the codes of system and stage. */
const STAGES: Record<string, readonly string[]> = {
  GENERAL: ['SECONDARY'],
  AZHAR: ['SECONDARY'],
  EGYPTIAN_BACCALAUREATE: ['SECONDARY'],
  // Year 10 and up; its LOWER_SECONDARY is Years 7 to 9.
  BRITISH: ['IGCSE', 'A_LEVEL'],
  // Grade 9 and up.
  AMERICAN: ['HIGH'],
};

/**
 * Whether the student's assistant is for this stage (M10.4, D122): secondary only. A system or
 * stage added later is out until it is written here.
 */
export const assistantFits = (place: { system: string; stage: string } | undefined): boolean =>
  !!place && !!STAGES[place.system]?.includes(place.stage);
