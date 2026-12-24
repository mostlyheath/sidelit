"""Run the bundled Scorro core in a private system JavaScriptCore context."""
import ctypes as c
import ctypes.util
import json
from pathlib import Path
import sys


class Engine:
    def __init__(self):
        library = ("/System/Library/Frameworks/JavaScriptCore.framework/JavaScriptCore"
                   if sys.platform == "darwin" else
                   c.util.find_library("javascriptcoregtk-4.1") or c.util.find_library("javascriptcoregtk-6.0"))
        if not library:
            raise OSError("JavaScriptCore not installed")
        api = c.CDLL(library)
        ptr, size = c.c_void_p, c.c_size_t

        def bind(name, result, *args):
            fn = getattr(api, "JS" + name)
            fn.argtypes = args
            fn.restype = result
            return fn

        self.string = bind("StringCreateWithUTF8CString", ptr, c.c_char_p)
        self.free = bind("StringRelease", None, ptr)
        self.value = bind("ValueMakeString", ptr, ptr, ptr)
        self.run = bind("ObjectCallAsFunction", ptr, ptr, ptr, ptr, size, c.POINTER(ptr), c.POINTER(ptr))
        self.copy = bind("ValueToStringCopy", ptr, ptr, ptr, c.POINTER(ptr))
        self.capacity = bind("StringGetMaximumUTF8CStringSize", size, ptr)
        self.encode = bind("StringGetUTF8CString", size, ptr, ptr, size)
        self.release = bind("GlobalContextRelease", None, ptr)
        evaluate = bind("EvaluateScript", ptr, ptr, ptr, ptr, ptr, c.c_int, c.POINTER(ptr))
        source = (Path(__file__).parent / "generated/engine.js").read_bytes()
        self.ctx = bind("GlobalContextCreate", ptr, ptr)(None)
        self.functions = {}
        # Only trusted build output and these two constant expressions are code.
        # The global Scorro object keeps its functions rooted between calls.
        for name, code in [("init", source), ("open", b"Scorro.open"), ("find", b"Scorro.find")]:
            script = self.string(code)
            try:
                fn = evaluate(self.ctx, script, None, None, 1, None)
                if not fn:
                    self.close()
                    raise ValueError("Engine unavailable")
                if name != "init":
                    self.functions[name] = fn
            finally:
                self.free(script)

    def call(self, method, argument):
        if not self.ctx or "\0" in argument:
            raise ValueError()
        text = self.string(argument.encode("utf-8"))
        try:
            arg = c.c_void_p(self.value(self.ctx, text))
            result = self.run(self.ctx, self.functions[method], None, 1, c.byref(arg), None)
            if not result:
                raise ValueError("Could not read document")
            output = self.copy(self.ctx, result, None)
            if not output:
                raise ValueError()
            try:
                buf = c.create_string_buffer(self.capacity(output))
                count = self.encode(output, buf, len(buf))
                return json.loads(buf.raw[:count - 1])
            finally:
                self.free(output)
        finally:
            self.free(text)

    def close(self):
        if self.ctx:
            self.release(self.ctx)
            self.ctx = None
