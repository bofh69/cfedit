import { describe, expect, it } from "vitest";
import {
  covers,
  findLicence,
  LicenceFile,
  licenceProblems,
  licencesFor,
  licenceTarget,
} from "../src/lib/licensefile";

const TEXT = [
  "comment Original artwork by David Gervais.",
  "license cc-by-3.0",
  "licenseurl https://creativecommons.org/licenses/by/3.0/legalcode",
  "sourcename David Gervais",
  "sourceurl http://pousse.rapiere.free.fr/tome/",
  "",
].join("\n");

const messages = (text: string, path?: string) =>
  licenceProblems(LicenceFile.parse(text), path).map(
    (p) => `${p.line === null ? "-" : p.line + 1} ${p.level}: ${p.message}`,
  );

describe("LicenceFile", () => {
  it("reads fields as CRE does and writes them back", () => {
    const f = LicenceFile.parse(TEXT);
    expect(f.toText()).toBe(TEXT);
    expect(f.fields().map((x) => [x.key, x.value])).toEqual([
      ["comment", "Original artwork by David Gervais."],
      ["license", "cc-by-3.0"],
      ["licenseurl", "https://creativecommons.org/licenses/by/3.0/legalcode"],
      ["sourcename", "David Gervais"],
      ["sourceurl", "http://pousse.rapiere.free.fr/tome/"],
    ]);
    const crlf = TEXT.replaceAll("\n", "\r\n").trimEnd();
    expect(LicenceFile.parse(crlf).toText()).toBe(crlf);
    expect(LicenceFile.parse("license \n").fields()[0]!.value).toBe("");
    expect(LicenceFile.parse("oops\n").malformed()).toEqual([0]);
  });

  it("finds licences however they are written", () => {
    expect(findLicence("CC BY-SA 4.0")?.id).toBe("cc-by-sa-4.0");
    expect(findLicence("CC-0")?.id).toBe("cc0");
    expect(findLicence("public domain ")?.id).toBe("public domain");
    expect(findLicence("cc-by 4.0")?.id).toBe("cc-by-4.0");
    expect(findLicence("WTFPL")).toBeNull();
  });

  it("changes only the lines an edit touches", () => {
    const f = LicenceFile.parse(TEXT);
    expect(f.setField(3, "  Someone  ").toText()).toBe(
      TEXT.replace("sourcename David Gervais", "sourcename Someone"),
    );
    // A second author goes after the first.
    expect(f.addField("sourcename", "Saiapatsu").toText()).toBe(
      TEXT.replace("sourceurl http", "sourcename Saiapatsu\nsourceurl http"),
    );
    expect(f.addField("attribution", "By D. G.").toText()).toBe(
      `attribution By D. G.\n${TEXT}`,
    );
    expect(f.swapLines(0, 1).toText()).toBe(
      TEXT.replace(
        "comment Original artwork by David Gervais.\nlicense cc-by-3.0",
        "license cc-by-3.0\ncomment Original artwork by David Gervais.",
      ),
    );
    expect(LicenceFile.parse("").addField("license", "cc0").toText()).toBe(
      "license cc0\n",
    );
    expect(() => f.setField(1, "a\nb")).toThrow();
    expect(() => f.setField(5, "x")).toThrow();
  });

  it("keeps the licence URL in step with the licence", () => {
    const f = LicenceFile.parse(TEXT);
    expect(f.chooseLicence(1, "cc-by-sa-4.0").toText()).toBe(
      TEXT.replace("license cc-by-3.0", "license cc-by-sa-4.0").replace(
        "/by/3.0/",
        "/by-sa/4.0/",
      ),
    );
    // A licence without a URL takes the old one out.
    expect(f.chooseLicence(1, "unknown").toText()).toBe(
      TEXT.replace("license cc-by-3.0", "license unknown").replace(
        /licenseurl .*\n/,
        "",
      ),
    );
    // A URL of its own is kept.
    const own = LicenceFile.parse(
      "license public domain\nlicenseurl http://nasa.gov/x\n",
    );
    expect(own.chooseLicence(0, "cc0").toText()).toBe(
      "license cc0\nlicenseurl http://nasa.gov/x\n",
    );
    // And one is added when there was none.
    expect(
      LicenceFile.parse("license unknown\n").chooseLicence(0, "cc0").toText(),
    ).toBe(
      "license cc0\nlicenseurl https://creativecommons.org/publicdomain/zero/1.0/\n",
    );
    // Two licences, each with its URL.
    const two = LicenceFile.parse(
      "sourceurl a.png\nlicense public domain\nsourceurl b.png\nlicense to-confirm\n",
    );
    expect(two.urlsOf(1)).toEqual([]);
    expect(two.chooseLicence(3, "cc0").toText()).toBe(
      "sourceurl a.png\nlicense public domain\nsourceurl b.png\nlicense cc0\nlicenseurl https://creativecommons.org/publicdomain/zero/1.0/\n",
    );
  });

  it("knows which images a licence covers", () => {
    expect(licenceTarget("arch/wall/stwall/stwall.base.LICENSE")).toEqual({
      dir: "arch/wall/stwall",
      name: "stwall",
      faceset: "base",
    });
    expect(licenceTarget("arch/misc/go/LICENSE")).toBeNull();
    const lic = "arch/wall/stwall/stwall.base.LICENSE";
    expect(covers(lic, "arch/wall/stwall/stwall_0.base.111.png")).toBe(true);
    expect(covers(lic, "arch/wall/stwall/stwall_F.base.x11.png")).toBe(true);
    expect(covers(lic, "arch/wall/stwall/stwall.clsc.111.png")).toBe(false);
    expect(covers(lic, "arch/wall/stwall/stwall_door.base.111.png")).toBe(
      false,
    );
    expect(covers(lic, "arch/other/stwall.base.111.png")).toBe(false);
    expect(licencesFor("arch/wall/stwall/stwall_A.base.111.png")).toEqual([
      "arch/wall/stwall/stwall_A.base.LICENSE",
      "arch/wall/stwall/stwall.base.LICENSE",
    ]);
    expect(licencesFor("arch/a/giant.clsc.x12.png")).toEqual([
      "arch/a/giant.clsc.LICENSE",
    ]);
    expect(licencesFor("arch/a/readme.txt")).toEqual([]);
  });
});

describe("licenceProblems", () => {
  it("finds nothing wrong in a good file", () => {
    expect(messages(TEXT, "arch/a/b.base.LICENSE")).toEqual([]);
  });

  it("finds what is wrong or worth a look", () => {
    expect(
      messages(
        "colour red\nbroken\nlicense CC BY 3.0\nlicenseurl https://example.com/\ncomment \n",
        "arch/a/LICENSE.LICENSE",
      ),
    ).toEqual([
      "- error: CRE reads the face from the file name: it must be name.faceset.LICENSE.",
      "2 error: CRE cannot read “broken”: a line is a field name, a space and its value.",
      "1 warning: CF Creator does not know the field “colour”; CRE shows it as it is.",
      "5 warning: Comment is empty.",
      "3 warning: The licence is usually written “cc-by-3.0”, not “CC BY 3.0”.",
      "4 warning: The licence URL is not CC BY 3.0's (https://creativecommons.org/licenses/by/3.0/legalcode).",
      "3 warning: cc-by-3.0 asks for the author to be named: fill in Author or Attribution.",
    ]);
    expect(messages("comment hi\n")).toEqual(["- error: No licence is given."]);
    expect(messages("license unknown\nlicense WTFPL\nlicense cc0\n")).toEqual([
      "1 warning: The licence is not known (unknown): the image may not be free to use.",
      "2 warning: CF Creator does not know the licence “WTFPL”.",
      "3 warning: There is no licence URL (https://creativecommons.org/publicdomain/zero/1.0/).",
    ]);
  });
});
