interface Version {
  label: string;
  basePath: string;
}

export async function mountVersions(): Promise<void> {
  const root = import.meta.env.VITE_PAGES_ROOT;
  if (!root) {
    return;
  }
  const container = document.querySelector<HTMLElement>('#versions')!;
  try {
    const response = await fetch(`${root}versions.json`);
    if (!response.ok) {
      throw new Error('Version catalogue unavailable');
    }
    const catalogue: { versions: Version[] } = await response.json();
    const select = document.createElement('select');
    select.id = 'version-select';
    select.setAttribute('aria-label', 'Application version');
    for (const version of catalogue.versions) {
      if (!version.basePath.startsWith(root) || !version.basePath.endsWith('/')) {
        continue;
      }
      const option = document.createElement('option');
      option.value = version.basePath;
      option.textContent = version.label;
      option.selected = version.basePath === import.meta.env.BASE_URL;
      select.append(option);
    }
    select.addEventListener('change', () => {
      window.location.assign(select.value + window.location.search + window.location.hash);
    });
    container.append(select);
  } catch {
    container.textContent = 'Versions unavailable';
  }
}
