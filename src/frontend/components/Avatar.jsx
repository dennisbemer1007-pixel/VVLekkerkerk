import { useEffect, useState } from 'react';
import { getToken } from '../hooks/useApi.js';

export default function Avatar({ person, size = 'md', className = '' }) {
  const sizes = {
    sm: 'h-8 w-8 text-xs',
    md: 'h-10 w-10 text-sm',
    lg: 'h-14 w-14 text-base',
  };
  const box = sizes[size] || sizes.md;
  const name = person?.name || '?';
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  const photoUrl = person?.photoUrl || '';
  const needsAuthFetch = photoUrl.startsWith('/uploads/photos/');
  const [blobUrl, setBlobUrl] = useState('');

  useEffect(() => {
    if (!needsAuthFetch) {
      setBlobUrl('');
      return undefined;
    }
    const controller = new AbortController();
    let objectUrl = '';
    let active = true;
    const legacyToken = getToken();
    const headers = legacyToken ? { Authorization: `Bearer ${legacyToken}` } : undefined;

    fetch(photoUrl, {
      credentials: 'include',
      headers,
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (active) setBlobUrl('');
      });

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoUrl, needsAuthFetch]);

  const resolvedSrc = needsAuthFetch ? blobUrl : photoUrl;

  if (resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={name}
        className={`${box} shrink-0 rounded-full object-cover border-2 border-vvl-border bg-vvl-secondary ${className}`}
      />
    );
  }

  return (
    <span
      className={`${box} inline-flex shrink-0 items-center justify-center rounded-full border-2 border-vvl-primary bg-vvl-primary font-bold text-white ${className}`}
      aria-hidden
    >
      {initials || '?'}
    </span>
  );
}
