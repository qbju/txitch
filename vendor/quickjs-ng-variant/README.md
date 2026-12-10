@jitl/quickjs-ng-wasmfile-release-sync 0.32.0, rebuilt against QuickJS-ng v0.18.0
(upstream quickjs-emscripten still ships QuickJS-ng 0.12.1).
Changes to c/interface.c for the 0.18 API: interrupt handler takes JSContext*,
ArrayBuffers are created with JS_NewArrayBufferCopy.
