export function cameraNameScope(cameraName: string): string {
  // Encode the raw name as one RFC 3986 path segment.
  const segment = encodeURIComponent(cameraName).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `onvif://www.onvif.org/name/${segment}`;
}
