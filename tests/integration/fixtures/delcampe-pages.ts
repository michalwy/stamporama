// A Delcampe of four pages: the list of continents, and one page for each. Trimmed from the real
// markup, whose shapes `tests/unit/delcampe-category-catalog-rules.test.ts` covers.

const ROOT = "/en_GB/collectables/category-id/stamps/";

const leaf = (name: string, id: string) =>
  `<li><span class="flex"><span>${name}</span><div><span class="label-blue-light">#${id}</span></div></span></li>`;
const link = (path: string, name: string) => `<li><span class="flex"><a href="${path}" title="${name}">${name}</a></span></li>`;
const page = (children: string) => `<ul class="nls category-bloc">${children}</ul>`;

export const categoryPages: Record<string, string> = {
  [ROOT]: page(link(`${ROOT}africa/`, "Africa") + link(`${ROOT}asia/`, "Asia") + link(`${ROOT}europe/`, "Europe")),
  [`${ROOT}africa/`]: page(leaf("Egypt", "101") + leaf("Togo", "102")),
  [`${ROOT}asia/`]: page(leaf("Japan", "201")),
  [`${ROOT}europe/`]: page(leaf("Poland", "301") + leaf("Malta", "302")),
};

/** What a whole pass over them stores. */
export const categoryIds = ["101", "102", "201", "301", "302"];
