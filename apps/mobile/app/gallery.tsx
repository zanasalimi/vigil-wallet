import { Redirect } from 'expo-router';

type GalleryModule = typeof import('../src/components/gallery/ComponentGallery');

// Release bundles define __DEV__ as false, so Metro drops this branch together with the
// require inside it. The gallery code is then absent from the shipped app, and the route
// only redirects. A static import could not be dropped this way.
const Gallery = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../src/components/gallery/ComponentGallery') as GalleryModule).ComponentGallery
  : null;

export default function GalleryRoute() {
  if (Gallery === null) return <Redirect href="/" />;
  return <Gallery />;
}
