/* Список версий Аки. Данные берутся из публичных релизов GitHub. */
(() => {
  const REPO = "stolbik/Aka-download";
  const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`;
  const list = document.getElementById("release-list");
  const latestButton = document.getElementById("latest-download");
  const latestSource = document.getElementById("latest-source");
  const latestMeta = document.getElementById("latest-meta");

  const fmtDate = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  function humanSize(bytes) {
    if (!bytes) return "";
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} ГБ` : `${Math.round(mb)} МБ`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function shaEntries(body) {
    const entries = [];
    for (const line of (body || "").split("\n")) {
      if (!/SHA-256/i.test(line)) continue;
      const hash = line.match(/\b([a-f0-9]{64})\b/i);
      if (!hash) continue;
      const label = line
        .replace(/SHA-256/i, "")
        .replace(hash[1], "")
        .replace(/[():]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      entries.push({ label: label || "APK", hash: hash[1] });
    }
    return entries;
  }

  function assetButton(asset, primary) {
    const a = el("a", `button small${primary ? " primary" : " ghost"}`);
    const isApk = /\.apk$/i.test(asset.name);
    const isZip = /\.zip$/i.test(asset.name);
    let label = asset.name;
    if (isApk) label = "Скачать APK";
    else if (isZip) label = "Исходники (ZIP)";
    const size = humanSize(asset.size);
    a.textContent = size ? `${label} · ${size}` : label;
    a.href = asset.browser_download_url;
    a.rel = "noopener";
    a.title = asset.name;
    return a;
  }

  function renderRelease(release, isLatest) {
    const card = el("article", `release${isLatest ? " latest" : ""}`);

    const head = el("div", "release-head");
    const title = el("h3", null, release.name || release.tag_name);
    if (isLatest) title.append(el("span", "badge", "последняя"));
    head.append(title);
    if (release.published_at) {
      head.append(el("time", null, fmtDate.format(new Date(release.published_at))));
    }
    card.append(head);

    const apks = (release.assets || []).filter((a) => /\.apk$/i.test(a.name));
    const zips = (release.assets || []).filter((a) => /\.zip$/i.test(a.name));

    const notes = (release.body || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !/^SHA-256/i.test(line) && !/^#/.test(line));

    if (notes.length) {
      const ul = el("ul");
      for (const line of notes) {
        ul.append(el("li", null, line.replace(/^[-*•]\s*/, "")));
      }
      card.append(ul);
    }

    const shas = shaEntries(release.body);
    for (const entry of shas) {
      card.append(el("div", "meta", `SHA-256 ${entry.label}: ${entry.hash}`));
    }

    const actions = el("div", "actions");
    apks.forEach((asset, index) => actions.append(assetButton(asset, index === 0)));
    zips.forEach((asset) => actions.append(assetButton(asset, false)));
    if (shas.length) {
      const copy = el("button", "copy", "Копировать SHA-256");
      copy.type = "button";
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(shas.map((entry) => entry.hash).join("\n"));
          copy.textContent = "Скопировано";
          setTimeout(() => (copy.textContent = "Копировать SHA-256"), 1500);
        } catch {
          copy.textContent = "Не удалось скопировать";
        }
      });
      actions.append(copy);
    }
    card.append(actions);
    return card;
  }

  function versionKey(tag) {
    const match = (tag || "").match(/^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?/i);
    if (!match) return [0, 0, 0, 0, tag || ""];
    return [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4] || 0),
      tag || "",
    ];
  }

  function compareReleases(a, b) {
    const ka = versionKey(a.tag_name);
    const kb = versionKey(b.tag_name);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] === kb[i]) continue;
      return ka[i] < kb[i] ? 1 : -1;
    }
    return 0;
  }

  function render(releases) {
    const published = releases
      .filter(
        (r) => !r.draft && (r.assets || []).some((a) => /\.apk$/i.test(a.name)),
      )
      .sort(compareReleases);
    if (!published.length) {
      list.replaceChildren(
        el("p", "note", "Релизов пока нет. Загляни позже или открой архив на GitHub."),
      );
      return;
    }

    list.replaceChildren();
    published.forEach((release, index) => {
      list.append(renderRelease(release, index === 0));
    });

    const latest = published[0];
    const apk = latest.assets.find((a) => /\.apk$/i.test(a.name));
    if (apk) {
      latestButton.href = apk.browser_download_url;
      latestMeta.textContent = `${latest.name || latest.tag_name} · APK · ${humanSize(apk.size)}`;
    }
    const zip = latest.assets.find((a) => /\.zip$/i.test(a.name));
    if (zip) {
      latestSource.href = zip.browser_download_url;
      latestSource.textContent = `Исходники (ZIP) · ${humanSize(zip.size)}`;
    } else {
      latestSource.style.display = "none";
    }
  }

  fetch(API, { headers: { Accept: "application/vnd.github+json" } })
    .then((response) => {
      if (!response.ok) throw new Error(`GitHub API: ${response.status}`);
      return response.json();
    })
    .then(render)
    .catch(() => {
      list.replaceChildren();
      const message = el(
        "p",
        "note",
        "Не удалось загрузить список версий. Открой архив релизов на GitHub.",
      );
      const link = el("a", null, "Открыть релизы");
      link.href = `https://github.com/${REPO}/releases`;
      message.append(" ", link);
      list.append(message);
      latestButton.href = `https://github.com/${REPO}/releases/latest`;
      latestMeta.textContent = "APK · Android 10+";
    });
})();
