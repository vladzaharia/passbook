// The Worker has no browser globals: the few shared web files that use them are their own project
// (tsconfig.dom-shared.json). If this stops being an error, the DOM lib leaked into the Worker.
// @ts-expect-error window is not declared in the Worker project
void window.location;
