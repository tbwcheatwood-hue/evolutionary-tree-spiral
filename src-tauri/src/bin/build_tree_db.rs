use evolutionary_tree_spiral_lib::pack_builder::compile_from_cli_paths;
use std::env;
use std::path::PathBuf;
use std::process;

fn print_usage() {
    eprintln!(
        "Usage: build_tree_db [--otl <tree.tre|.tgz>] [--taxonomy <taxonomy.tsv|.tgz>] [--names <names.dmp|.tar.gz>] --out <output.db> [--pack-id <id>] [--name <title>] [--zstd]"
    );
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") {
        print_usage();
        process::exit(if args.is_empty() { 1 } else { 0 });
    }

    let mut otl: Option<PathBuf> = None;
    let mut taxonomy: Option<PathBuf> = None;
    let mut names: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut pack_id = "otl_full".to_string();
    let mut pack_name = "Open Tree of Life".to_string();
    let mut write_zstd = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--otl" => {
                i += 1;
                otl = args.get(i).map(PathBuf::from);
            }
            "--taxonomy" => {
                i += 1;
                taxonomy = args.get(i).map(PathBuf::from);
            }
            "--names" => {
                i += 1;
                names = args.get(i).map(PathBuf::from);
            }
            "--out" => {
                i += 1;
                out = args.get(i).map(PathBuf::from);
            }
            "--pack-id" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    pack_id = v.clone();
                }
            }
            "--name" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    pack_name = v.clone();
                }
            }
            "--zstd" => {
                write_zstd = true;
            }
            other => {
                eprintln!("Unknown flag: {other}");
                print_usage();
                process::exit(1);
            }
        }
        i += 1;
    }

    let out_path = match out {
        Some(p) => p,
        None => {
            eprintln!("Error: --out <output.db> is required");
            print_usage();
            process::exit(1);
        }
    };

    match compile_from_cli_paths(
        otl.as_deref(),
        taxonomy.as_deref(),
        names.as_deref(),
        &out_path,
        &pack_id,
        &pack_name,
        write_zstd,
    ) {
        Ok(info) => {
            println!(
                "Built taxonomy pack '{}' ({}) -> {} ({} nodes, {} extant species, {} extinct, {} common names)",
                info.name,
                info.pack_id,
                info.file_path,
                info.total_nodes,
                info.extant_species,
                info.extinct_taxa,
                info.common_names_mapped
            );
        }
        Err(err) => {
            eprintln!("Failed to build taxonomy pack: {err}");
            process::exit(1);
        }
    }
}
