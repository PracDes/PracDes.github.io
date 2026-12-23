export function download(name, blob) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  try { a.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
