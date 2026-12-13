// Which categories a Category Sale covers, as the owner taps the chips. Kept apart from the screen so it can be tested.
//   all = true  -> every category (now and any added later); ids is empty
//   all = false -> only the ids in the list

export interface CategoryPick { all: boolean; ids: string[] }

/** Tap one category chip. While "All" is on, the tap takes that one OUT (every other category stays); picking every category by hand turns "All" on. */
export const pickCategory = (cur: CategoryPick, id: string, choiceIds: string[]): CategoryPick => {
  const chosen = cur.all ? [...choiceIds] : cur.ids.filter((x) => choiceIds.includes(x) || x === id); // forget categories that were removed meanwhile
  const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
  if (choiceIds.length > 0 && choiceIds.every((c) => next.includes(c))) return { all: true, ids: [] };
  return { all: false, ids: next };
};

/** Tap the "All" chip: on -> off clears the list, off -> on covers everything. */
export const pickAll = (cur: CategoryPick): CategoryPick => (cur.all ? { all: false, ids: [] } : { all: true, ids: [] });
