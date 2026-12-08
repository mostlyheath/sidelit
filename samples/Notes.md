# Alerts and footnotes

Agents write GitHub alerts and footnotes often. While reading, an alert shows its kind as a word and an icon, and a footnote reference is a small raised number that leads to its note.[^how]

> [!NOTE]
> Useful information that people should know, even when skimming.

> [!TIP]
> Helpful advice for doing things better or more easily.

> [!IMPORTANT]
> Key information people need to reach their goal.

> [!WARNING]
> Urgent information that needs attention right away, to avoid problems.

> [!CAUTION]
> Advises about the risks or negative outcomes of certain actions.

A plain quote stays a quote:

> Saves stay deliberate. A draft survives every outside change.

## Footnotes

The numbers follow the order in which notes are first referred to, not their labels.[^z] This sentence refers to the first note again,[^how] and this one to a note with a long label.[^long-label]

A reference to a note that does not exist stays as it is written: [^missing].

## Awkward cases

> [!NOTE] A marker with text on the same line is a plain quote.

> Text first, then the marker:
> [!WARNING]

> [!HINT]
> An unknown kind is a plain quote.

> [!tip]
> The kind may be written in lower case.

> [!CAUTION]
>
> * An alert may hold a list,
> * and a footnote.[^in-alert]

[^how]: Nothing here changes the document. Switch to Source to see the text as it is.

[^z]: Labelled `z`, numbered by where it is first referred to.

[^long-label]: A note can run to more than one paragraph.

    Its second paragraph is indented four spaces.

[^in-alert]: Referred to from inside an alert.

[^unused]: Nothing in the text refers to this note, so it has no number.

[^ab]: A short label fits where the number would be.
