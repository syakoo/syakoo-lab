/**
 * Stops rendering when a static page is asked for content that does not exist.
 *
 * Unknown ids never get this far: the router answers 404 for anything outside `staticPaths`.
 * Reaching it means `staticPaths` and the readers disagree, so it fails the build.
 */
export function notFound(): never {
  throw new Error("Content not found for a path listed in staticPaths");
}
