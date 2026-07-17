function pageResult(rows, query, options = {}) {
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;
  const q = query.q ? query.q.toLocaleLowerCase() : "";
  let filtered = rows;
  if (query.status) filtered = filtered.filter((row) => row.status === query.status);
  if (query.specialty) filtered = filtered.filter((row) => row.specialty === query.specialty);
  if (query.doctorId) filtered = filtered.filter((row) => row.doctorId === query.doctorId || row.id === query.doctorId);
  if (q) filtered = filtered.filter((row) => options.searchFields.some((field) => String(row[field] || "").toLocaleLowerCase().includes(q)));
  const sortField = options.sortFields[query.sort] || options.defaultSort;
  const direction = query.sort === "scheduledAtDesc" || query.sort === "nameDesc" ? -1 : 1;
  filtered = [...filtered].sort((left, right) => String(left[sortField] || "").localeCompare(String(right[sortField] || "")) * direction);
  return { items: filtered.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)) } };
}

module.exports = { pageResult };
