export const manual = Array.from({ length: 600 }, (_, i) =>
  "## Task " + i + "\n\n- Run **step " + i + "** with `--check`.\n- Review the output before continuing.\n\n" +
  "| Name | Value |\n| --- | --- |\n| State | Running |\n| Index | " + i + " |\n\n").join("");
