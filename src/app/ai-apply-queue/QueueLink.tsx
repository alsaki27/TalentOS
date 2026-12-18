"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentPropsWithoutRef } from "react";

export function pushQueueUrl(href: string) {
  if (href !== window.location.pathname + window.location.search + window.location.hash) {
    window.history.pushState(null, "", href);
  }
}

export function replaceQueueUrl(href: string) {
  window.history.replaceState(null, "", href);
}

// Queue links only change query parameters. Leave modified clicks to the browser
// so the same URLs still work in new tabs and can be copied and shared.
export function QueueLink({ href, onClick, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) {
  const pathname = usePathname();
  if (href.split(/[?#]/, 1)[0] !== pathname) return <Link {...props} href={href} onClick={onClick} />;
  return <a {...props} href={href} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        (props.target && props.target !== "_self") || props.download != null) return;
    onClick?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    pushQueueUrl(href);
  }} />;
}
