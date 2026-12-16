// Use the same exact posting identity for capture and application evidence.
function parseEasyApplyPosting(value, base) {
  if (typeof value !== 'string' || !/^(?:https:\/\/|\/[^/])/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const { hostname, pathname, searchParams } = url;
    if (/^(?:[a-z]{2,3}\.)?linkedin\.com$/.test(hostname)) {
      const id = pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d{1,20})\/?$/)?.[1];
      return id ? { platform: 'linkedin', id, url } : null;
    }
    if (/^(?:[a-z]{2,3}\.)?indeed\.(?:com|co\.uk|ca|co\.in|com\.au)$/.test(hostname) && /^\/(?:m\/)?viewjob\/?$/.test(pathname)) {
      const ids = searchParams.getAll('jk');
      return ids.length === 1 && /^[a-f\d]{16}$/i.test(ids[0]) ? { platform: 'indeed', id: ids[0].toLowerCase(), url } : null;
    }
    if (/^(?:[a-z]{2,3}\.)?glassdoor\.(?:com|co\.uk|ca|co\.in|com\.au)$/.test(hostname) && /^\/job-listing\/[^/]+\/?$/.test(pathname)) {
      const ids = searchParams.getAll('jl');
      return ids.length === 1 && /^\d{1,20}$/.test(ids[0]) ? { platform: 'glassdoor', id: ids[0], url } : null;
    }
    if (/^(?:www\.)?simplyhired\.com$/.test(hostname)) {
      const id = pathname.match(/^\/job\/([A-Za-z0-9_-]{54})\/?$/)?.[1];
      return id ? { platform: 'simplyhired', id, url } : null;
    }
  } catch { /* Not a posting URL. */ }
  return null;
}
