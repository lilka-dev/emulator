// Latest KeiraOS release. The deploy bundles it next to the page
// (firmware/latest.json, same origin); a build without it uses the copy that
// flasher.lilka.dev bundles, which GitHub Pages serves with CORS.
const FLASHER = 'https://flasher.lilka.dev/';

async function findLatest(language) {
  try {
    const response = await fetch('firmware/latest.json', { cache: 'no-cache' });
    if (response.ok) {
      const latest = await response.json();
      if (latest.files?.[language]) return { tag: latest.tag, url: latest.files[language] };
    }
  } catch { /* not bundled with this build */ }
  const response = await fetch(FLASHER + 'firmware/releases.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('Не вдалося отримати список версій KeiraOS');
  const name = `KeiraOS_merged_${language}.bin`;
  for (const release of await response.json()) {
    if (release.draft || release.prerelease) continue;
    const asset = release.assets?.find((item) => item.name === name && item.local_url);
    if (asset) return { tag: release.tag_name, url: FLASHER + asset.local_url };
  }
  throw new Error('Не знайдено збірки KeiraOS ' + language);
}

export async function downloadLatest(language, onStatus) {
  onStatus('Пошук останньої KeiraOS…');
  const { tag, url } = await findLatest(language);
  onStatus(`Завантаження KeiraOS ${tag}…`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`KeiraOS ${tag}: HTTP ${response.status}`);
  return { tag, name: `KeiraOS_${tag}_${language}.bin`, bytes: new Uint8Array(await response.arrayBuffer()) };
}
