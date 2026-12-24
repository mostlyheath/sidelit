-- This action runs in the invoking Rex session. The launcher supplies the
-- installed reader path and one requested document as separate argv entries.
rex.action {
    name = "scorro",
    title = "Read Markdown in Scorro",
    args = { anchor = "string", reader = "string", path = "string" },
    run = function(ctx, args)
        local split, err = rex.session.new_split {
            anchor_id = args.anchor, direction = "horizontal", side = "after", focus = false,
            layout = rex.layout.block {
                flavor = "com.superlogical.terminal.shell",
                label = "Scorro",
                options = { shell = "none", command = { "python3", "-I", args.reader, args.path } },
            },
        }
        if not split then error(err) end
        return split.block_ids[1]
    end,
}
