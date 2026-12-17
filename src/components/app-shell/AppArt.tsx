import { APP_ART, APP_ART_DEFS, type AppArtName } from './app-art-data';

/** Adds the shared gradients for the app pictures once (the shell renders it in the app look). */
export function AppArtDefs() {
  return <div aria-hidden="true" className="pointer-events-none absolute h-0 w-0 overflow-hidden" dangerouslySetInnerHTML={{ __html: APP_ART_DEFS }} />;
}

/** One picture from our drawn CeenAiX set. */
export function AppArt({ name, size = 64 }: { name: AppArtName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      aria-hidden="true"
      className="cx-art block"
      dangerouslySetInnerHTML={{ __html: APP_ART[name] }}
    />
  );
}
