/**
 * A session stood in for, answering the cavities' commands (`spec/engine/workers.md`, "In a notebook and on a served page").
 *
 * `answer` is given what `View.search_request` is given and answers as it does: a check says what the session knows, and this
 * carries it over the questions a page asks of any command: `run`, then `wait` until it ends, then `release`.
 */
export function searchSession(answer) {
  const works = new Map();
  const asked = ({ command, parameters: { member, start, end, min_radius: minRadius, min_separation: minSeparation, accuracy, opening } }) => ({
    accuracy, ...(opening ? { opening } : {}), ...(minRadius === null ? {} : { minRadius }), ...(minSeparation === null ? {} : { minSeparation }),
    ...(command === "search" ? (member === null ? {} : { index: member }) : command === "follow" ? { prefetch: [start, end] } : end === undefined ? { track: true } : { cachedTrack: end }),
  });
  const work = async (question) => {
    const { ok, error, ...values } = await answer(asked(question));
    if (!ok) return { error: error ?? "the session did not answer" };
    if (values.document?.frames?.cavityTrack && question.command === "link") values.cavityTrack = values.document.frames.cavityTrack;
    return { token: "stood-in", values, layers: {}, arrays: {}, layerArrays: {} };
  };
  return async ({ id, compute }) => {
    const { op, work: name } = compute;
    if (op === "run") works.set(name, work(compute));
    const end = op === "wait" ? await works.get(name) : undefined;
    if (op === "release") works.delete(name);
    return { id, ok: true, work: name, ...(end ? { seen: 0, progress: null, end } : {}) };
  };
}
