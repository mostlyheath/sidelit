"""Apply identical test instrumentation to the two disposable Actions checkouts."""
from pathlib import Path
import os
import sys


def prepare(tree):
    src = tree / 'src-tauri/src'
    remote = src / 'remote'
    changes = {}
    for path, before, after in [
        (remote / 'mod.rs', 'impl Default for Remote {', '''#[cfg(any(test, feature = "desktop-test"))]
pub mod mac_fixture;

impl Default for Remote {'''),
        (remote / 'mod.rs', '        Self::with_ssh(ssh::Ssh::system())', '''        #[cfg(any(test, feature = "desktop-test"))]
        if std::env::var_os("SIDELIT_PDF_BENCH").is_some() {
            return mac_fixture::remote();
        }
        Self::with_ssh(ssh::Ssh::system())'''),
        (remote / 'link.rs', '.call_with_cancel("pdfChunk", fields, CALL_WAIT, Some(cancel))',
         '''.call_with_cancel("pdfChunk", fields, CALL_WAIT, Some(cancel))
            .inspect(|reply| super::mac_fixture::received(reply))'''),
        (src / 'main.rs', '            remote::remote_pdf_start,', '''            remote::mac_fixture::benchmark_replies,
            remote::remote_pdf_start,'''),
    ]:
        text = changes.get(path, path.read_text())
        if text.count(before) != 1:
            raise ValueError('Review the PDF benchmark insertion points')
        changes[path] = text.replace(before, after)
    with (remote / 'mac_fixture.rs').open('x') as output:
        output.write(Path(__file__).with_name('mac_fixture.rs').read_text())
    for path, text in changes.items():
        path.write_text(text)


if __name__ == '__main__':
    if os.getenv('GITHUB_ACTIONS') != 'true' or sys.platform != 'darwin':
        raise SystemExit('Only prepare disposable Mac runner checkouts')
    for name in ('baseline', 'candidate'):
        prepare(Path(os.environ['GITHUB_WORKSPACE']) / name)
