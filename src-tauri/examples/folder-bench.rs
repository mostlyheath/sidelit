// Times the backend's folder and file work in a temporary folder of 50,000 documents in nested directories:
// listing a directory, file-name search, content search, and opening a 256 KiB file with its hash. Prints the
// median and fastest of several runs. The budgets and recorded numbers are in docs/performance.md.
//
//   cargo run --release --manifest-path src-tauri/Cargo.toml --example folder-bench [PARENT_FOLDER]
//
// The folder is made under PARENT_FOLDER, or the system's temporary folder, and removed afterwards. On Linux
// /tmp is often in memory; give a folder on disk to time the disk.
#[allow(dead_code)]
#[path = "../src/files.rs"]
mod files;
#[allow(dead_code)]
#[path = "../src/search.rs"]
mod search;

use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};

const FILES: usize = 50_000;
const RUNS: usize = 9;

struct Timing {
    median: f64,
    fastest: f64,
}

fn time(mut run: impl FnMut()) -> Timing {
    run();
    let mut times: Vec<f64> = (0..RUNS)
        .map(|_| {
            let start = Instant::now();
            run();
            start.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    times.sort_by(f64::total_cmp);
    Timing {
        median: times[RUNS / 2],
        fastest: times[0],
    }
}

fn row(measure: &str, budget: f64, timing: Timing) {
    let verdict = if timing.median <= budget {
        "within"
    } else {
        "over"
    };
    println!(
        "| {measure} | {:.1} ms | {:.1} ms | {budget} ms | {verdict} |",
        timing.median, timing.fastest
    );
}

// 10 × 10 × 10 directories of 50 documents each, every file about 1 KiB, one in a hundred mentioning "needle".
fn make_tree(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut leaves = Vec::new();
    let mut made = 0;
    for a in 0..10 {
        for b in 0..10 {
            for c in 0..10 {
                let dir = root.join(format!("area-{a}/topic-{b}/part-{c}"));
                fs::create_dir_all(&dir)?;
                for n in 0..FILES / 1000 {
                    let mention = if made % 100 == 0 { "needle " } else { "" };
                    let body = format!(
                        "# Note {made}\n\n{mention}{}\n",
                        "The plan says what the work is for and who reads it. ".repeat(18)
                    );
                    fs::write(dir.join(format!("note-{n}.md")), body)?;
                    made += 1;
                }
                leaves.push(dir);
            }
        }
    }
    Ok(leaves)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let parent = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let folder = tempfile::tempdir_in(&parent)?;
    let root = files::canonical(folder.path())?;
    let started = Instant::now();
    let leaves = make_tree(&root)?;
    let flat = root.join("flat");
    fs::create_dir(&flat)?;
    for n in 0..5_000 {
        fs::write(flat.join(format!("page-{n:04}.md")), "# Page\n")?;
    }
    let large = root.join("large.md");
    let mut text = "Some text in a large document, line after line.\n".repeat(6_000);
    text.truncate(256 * 1024);
    fs::write(&large, text)?;
    eprintln!(
        "Made {FILES} documents in {} directories under {} in {:.1} s",
        leaves.len(),
        root.display(),
        started.elapsed().as_secs_f64()
    );

    println!("| Measure | Median | Fastest | Budget | |");
    println!("| --- | --- | --- | --- | --- |");
    row(
        "List a directory of 50 documents",
        100.0,
        time(|| assert_eq!(search::entries(&leaves[0]).unwrap().len(), 50)),
    );
    row(
        "List a directory of 5,000 documents",
        100.0,
        time(|| assert_eq!(search::entries(&flat).unwrap().len(), 5_000)),
    );
    // The walk stops at 50,000 entries, so a name nothing matches sees as much of the folder as any search can.
    row(
        "File-name search, no match (whole walk)",
        300.0,
        time(|| {
            assert!(search::documents(&root, "nothing matches this")
                .unwrap()
                .paths
                .is_empty())
        }),
    );
    row(
        "File-name search, 50 matches",
        300.0,
        time(|| {
            assert!(!search::documents(&root, "area-3 topic-4 part-5")
                .unwrap()
                .paths
                .is_empty())
        }),
    );
    row(
        "Content search, 200 matches (its limit)",
        300.0,
        time(|| {
            assert_eq!(
                search::contents(&root, "needle").unwrap().matches.len(),
                200
            )
        }),
    );
    row(
        "Content search, no match (until a bound stops it)",
        300.0,
        time(|| {
            assert!(search::contents(&root, "nothing matches this")
                .unwrap()
                .matches
                .is_empty())
        }),
    );
    let size = fs::metadata(&large)?.len();
    row(
        &format!("Open a {} KiB file with its hash", size / 1024),
        50.0,
        time(|| {
            let path = files::canonical(&large).unwrap();
            assert_eq!(files::snapshot(&path).unwrap().text.len() as u64, size);
        }),
    );
    let walked = search::contents(&root, "nothing matches this")?;
    eprintln!(
        "A content search with no match stopped early: {}",
        walked.incomplete
    );
    Ok(())
}
