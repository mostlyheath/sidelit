tern.command({
    id = "read",
    title = "Read in Scorro",
    run = function(cx)
        local pane = cx.session:focused()
        local doc = pane and cx.session:read(pane, { lines = 1 })
        if not doc or doc.kind ~= "file" or not doc.path or doc.dirty
            or cx.hosts:current().kind ~= "local" then
            cx:toast("info", "Choose a saved local PDF or Markdown file, or run Scorro in the remote pane.")
            return
        end
        tern.process.run({ "python3", "-I", tern.plugin.dir .. "/scorro.py", doc.path },
            { env = { TERN_PANE = tostring(pane) }, timeout_ms = 250000 },
            function(result, window)
                if window and result.status ~= 0 then
                    window:toast("warning", "Scorro couldn’t open this document.")
                end
            end)
    end,
})
