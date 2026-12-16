function tokenLabel(tokens, k, c) {
  const hit = Object.entries(tokens).find(([, value]) => Array.isArray(value) && value[0] === k && value[1] === c);
  return hit ? `${hit[0]}(${k},${c})` : `(${k},${c})`;
}

export { tokenLabel };
