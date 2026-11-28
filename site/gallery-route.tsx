// The Components page, loaded on its own: the real gallery, and a note when a link names a
// component the gallery doesn't have.
import { useEffect } from "react";
import { GalleryPage, hasGalleryEntry } from "../ui/gallery";
import { toast } from "./sdk-shim";

export default function GalleryRoute({ name }: { name: string }) {
  const missing = name && !hasGalleryEntry(name) ? name : null;
  useEffect(() => {
    if (!missing) return;
    toast(`There's no component named "${missing.slice(0, 60)}". Here is every one.`);
    history.replaceState(null, "", "#/components");
    dispatchEvent(new HashChangeEvent("hashchange"));
  }, [missing]);
  return <GalleryPage subPath={missing ? "" : name} brand={false} />;
}
