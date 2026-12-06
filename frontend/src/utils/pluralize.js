export function pluralize(count, word, plural) {
  if (count === 1) return `${count} ${word}`
  return `${count} ${plural || word + 's'}`
}
