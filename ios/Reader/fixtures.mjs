// Private test inputs go straight to the ephemeral simulator's data container.
import { reports } from "../../bench/corpus/sections/inputs.mjs";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";

const inputs = reports(process.env.SCORRO_REPORT_DIR);
if (inputs.length !== 4) throw Error("Expected four exports");
function* archive() {
  for (const [name, body] of [
    ["measure.js", readFileSync("ios/Reader/measure.js")],
    ...inputs.map((input, i) => [i + ".json", Buffer.from(JSON.stringify(input))]),
  ]) {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write("0000600\0"+"0000000\0"+"0000000\0",100);
    header.write(body.length.toString(8).padStart(11,"0"),124);
    header.write("00000000000",136);
    header.write("        0",148);
    header.write(header.reduce((a,b) => a+b,0).toString(8).padStart(6,"0")+"\0 ",148);
    yield header;
    yield body;
    yield Buffer.alloc((512 - body.length % 512) % 512);
  }
  yield Buffer.alloc(1024);
}
Readable.from(archive()).pipe(createGzip()).pipe(process.stdout);
