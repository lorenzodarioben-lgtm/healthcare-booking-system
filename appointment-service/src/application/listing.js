// Pages rows held in memory. The PostgreSQL repositories page in SQL instead; this keeps
// the same rules for repositories that return a plain array.
function sortKey(value) {
  return value instanceof Date ? value.toISOString() : String(value || "");
}

function pageResult(rows, query, options = {}) {
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;
  const q = query.q ? query.q.toLocaleLowerCase() : "";
  let filtered = rows;
  if (query.status) filtered = filtered.filter((row) => row.status === query.status);
  if (query.specialty) filtered = filtered.filter((row) => row.specialty === query.specialty);
  if (query.doctorId) filtered = filtered.filter((row) => Number(row.doctorId) === Number(query.doctorId));
  // A half-open interval makes adjacent windows compose without returning the
  // same appointment twice: from is inclusive, while to is exclusive.
  if (query.from) filtered = filtered.filter((row) => Date.parse(row.startAt || row.date) >= Date.parse(query.from));
  if (query.to) filtered = filtered.filter((row) => Date.parse(row.startAt || row.date) < Date.parse(query.to));
  if (q) filtered = filtered.filter((row) => options.searchFields.some((field) => String(row[field] || "").toLocaleLowerCase().includes(q)));
  const sortField = options.sortFields[query.sort] || options.defaultSort;
  const direction = query.sort === "scheduledAtDesc" || query.sort === "nameDesc" ? -1 : 1;
  filtered = [...filtered].sort((left, right) => (sortKey(left[sortField]).localeCompare(sortKey(right[sortField])) || (left.id || 0) - (right.id || 0)) * direction);
  return { items: filtered.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)) } };
}

module.exports = { pageResult };
