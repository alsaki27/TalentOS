const countryNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

export function countryName(code: string | null | undefined): string | undefined {
  return code && /^[A-Z]{2}$/.test(code) ? countryNames.of(code) : undefined;
}

export function countryOptions(): { code: string; name: string }[] {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const options: { code: string; name: string }[] = [];
  for (const first of letters) {
    for (const last of letters) {
      const code = first + last;
      const name = countryName(code);
      if (name && new Intl.Locale("und", { region: code }).region === code) options.push({ code, name });
    }
  }
  return options.sort((left, right) => left.name.localeCompare(right.name));
}
