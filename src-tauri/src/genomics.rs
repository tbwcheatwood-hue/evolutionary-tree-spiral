use crate::storage::{cache_get_sequence, cache_put_sequence, db_path, open_db};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::AppHandle;

pub const MARKERS: [&str; 3] = ["Cytochrome c", "COI", "18S rRNA"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlignmentResult {
    pub taxon_a: String,
    pub taxon_b: String,
    pub resolved_a: String,
    pub resolved_b: String,
    pub marker: String,
    pub is_protein: bool,
    pub identity_pct: f64,
    pub exact_matches: usize,
    pub conservative_subs: usize,
    pub mismatches: usize,
    pub indels: usize,
    pub levenshtein_distance: usize,
    pub aligned_a: String,
    pub aligned_b: String,
    pub diff_mask: String,
    pub divergence_rate_per_100mya: Option<f64>,
}

const SEED_SEQUENCES: &[(&str, &str, &str)] = &[
    // Cytochrome c (60-aa conserved heme-binding & central core motif)
    (
        "Homo sapiens",
        "Cytochrome c",
        "GDVEKGKKIFIMKCSQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGYSYTAANKNKGIIWG",
    ),
    (
        "Canis lupus",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Panthera tigris",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Loxodonta africana",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Balaenoptera musculus",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Mammalia",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Corvus corax",
        "Cytochrome c",
        "GDIEKGKKIFVQKCSQCHTVEKGGKHKTGPNLHGLFGRKTGQAEGFSYTDANKNKGITWG",
    ),
    (
        "Falco peregrinus",
        "Cytochrome c",
        "GDIEKGKKIFVQKCSQCHTVEKGGKHKTGPNLHGLFGRKTGQAEGFSYTDANKNKGITWG",
    ),
    (
        "Aves",
        "Cytochrome c",
        "GDIEKGKKIFVQKCSQCHTVEKGGKHKTGPNLHGLFGRKTGQAEGFSYTDANKNKGITWG",
    ),
    (
        "Crocodylus porosus",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLIGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Reptilia",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLIGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Ambystoma mexicanum",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTCEKGGKHKTGPNLYGLIGRKTGQAAGFSYTDANKNKGITWG",
    ),
    (
        "Danio rerio",
        "Cytochrome c",
        "GDVEKGKKVFVQKCAQCHTVENGGKHKVGPNLWGLFGRKTGQAEGYSYTDANKSKGIVWN",
    ),
    (
        "Chordata",
        "Cytochrome c",
        "GDVEKGKKVFVQKCAQCHTVEKGGKHKVGPNLWGLFGRKTGQAEGYSYTDANKNKGIVWG",
    ),
    (
        "Octopus vulgaris",
        "Cytochrome c",
        "GDVAKGKKTFVQKCAQCHTVEKGGKHKTGPNLSGLFGRQSGQAPGYAYTDANKNKGITWG",
    ),
    (
        "Apis mellifera",
        "Cytochrome c",
        "GVPAGNAENGKKIFVQRCAQCHTVEAGGKHKVGPNLHGLFGRKTGQAPGFSYTDANKNKG",
    ),
    (
        "Animalia",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Plantae",
        "Cytochrome c",
        "ASFSEAPPGNPKAGEKIFKTKCAQCHTVEKGAGHKQGPNLNGLFGRQSGTTAGYSYSAAN",
    ),
    (
        "Fungi",
        "Cytochrome c",
        "TEFKAGSAKKGATLFKTRCLQCHTVEKGGPHKVGPNLHGIFGRHSGQAEGYSYTDANIKK",
    ),
    (
        "Eukarya",
        "Cytochrome c",
        "GDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG",
    ),
    (
        "Bacteria",
        "Cytochrome c",
        "GDAAKGEKEFNKCKACHMIQAPDGTDIIKGGKTGPNLYGVVGRKIASEEGFKYGEGILEV",
    ),
    (
        "Archaea",
        "Cytochrome c",
        "GDAAKGEKTFVKCAQCHTVDKGGKHKVGPNLYGVVGRKIAQAEGFKYGEGILEVAEKNK",
    ),
    (
        "LUCA",
        "Cytochrome c",
        "GDAAKGEKIFVQKCAQCHTVEKGGKHKTGPNLYGLVGRKTGQAEGYSYTDANKNKGITWG",
    ),
    // COI (90-bp conserved mitochondrial cytochrome c oxidase I fragment)
    (
        "Homo sapiens",
        "COI",
        "TCTTTATATTTTATTTTTGGAATTTGAGCAGGAATAGTAGGAACAGCCCTAAGCCTCCTAATTCGAACTGAACTAGGCCAACCAGGCAAC",
    ),
    (
        "Canis lupus",
        "COI",
        "ACTCTATATTTTATTTTTGGTGCATGAGCTGGAATAGTTGGAACTGCCCTAAGCCTACTAATTCGAGCAGAACTTGGCCAACCAGGTACT",
    ),
    (
        "Panthera tigris",
        "COI",
        "ACTCTATATTTTATTTTTGGAGCATGAGCCGGTATAGTGGGAACCGCCCTAAGTCTACTAATTCGTGCTGAACTAGGTCAGCCTGGTACT",
    ),
    (
        "Mammalia",
        "COI",
        "ACTCTATATTTTATTTTTGGAGCATGAGCTGGAATAGTAGGAACCGCCCTAAGCCTACTAATTCGAGCTGAACTAGGCCAACCAGGTACT",
    ),
    (
        "Corvus corax",
        "COI",
        "ACCCTATATCTAATCTTCGGTGCCTGAGCGGGCATAGTCGGTACTGCCCTAAGCTTACTCATCCGTGCAGAACTAGGTCAACCAGGCGCC",
    ),
    (
        "Aves",
        "COI",
        "ACCCTATATCTAATCTTCGGTGCCTGAGCGGGCATAGTCGGTACTGCCCTAAGCTTACTCATCCGTGCAGAACTAGGTCAACCAGGCGCC",
    ),
    (
        "Danio rerio",
        "COI",
        "ACCCTCTATCTTGTATTTGGTGCCTGAGCCGGAATAGTGGGTACCGCCCTAAGCCTCCTCATCCGAGCTGAGCTAAGCCAACCCGGATCA",
    ),
    (
        "Chordata",
        "COI",
        "ACCCTATATCTTATCTTTGGTGCCTGAGCCGGAATAGTAGGTACCGCCCTAAGCCTACTAATTCGAGCTGAGCTAGGCCAACCAGGTACT",
    ),
    (
        "Octopus vulgaris",
        "COI",
        "ACTTTATATTTTATTTTTGGAATATGATCAGGAATAGTAGGTACATCATTAAGTATACTAATTCGAGCAGAATTAGGACAACCTGGTGCT",
    ),
    (
        "Apis mellifera",
        "COI",
        "ACATTATATTTTATTTTTGGAATTTGATCAGGAATATTAGGAACATCATTAAGAATATTGATTCGAATTGAATTAGGATCACCTGGATCA",
    ),
    (
        "Animalia",
        "COI",
        "ACTTTATATTTTATTTTTGGAATATGATCAGGAATAGTAGGTACATCATTAAGCCTACTAATTCGAGCAGAACTAGGACAACCTGGTGCT",
    ),
    (
        "Plantae",
        "COI",
        "ACTCTATATTTTATCTTTGGTGCGTGAGCGGGAATGGTAGGTACCGCAATGAGTATTATGATTCGTTTAGAATTGGCTTCACCTGGTTCT",
    ),
    (
        "Fungi",
        "COI",
        "ACTTTATACTTCATTTTTGGTATATGAGCAGGTATGTTAGGTACAGCTATGAGTGTTATTATTAGAATGGAATTAGCTCAACCAGGTTCT",
    ),
    (
        "Eukarya",
        "COI",
        "ACTTTATATTTTATTTTTGGTATATGAGCAGGAATAGTAGGTACAGCTCTAAGTATACTAATTCGAGCTGAACTAGGTCAACCAGGTTCT",
    ),
    (
        "Bacteria",
        "COI",
        "ACCCTGTACCTGCTGTTCGGCGCCTGGGCCGGCATGGTCGGCACCGCCATGAGCATCCTGATCCGCGCCGAACTCGGCCAGCCCGGCTCG",
    ),
    (
        "Archaea",
        "COI",
        "ACTCTCTACCTCATATTCGGCGCATGGGCCGGAATGGTCGGTACAGCAATGAGCATTCTCATTCGCGCAGAGCTGGGACAGCCAGGGTCT",
    ),
    (
        "LUCA",
        "COI",
        "ACTCTATACTTCATATTCGGCGCATGAGCCGGAATAGTCGGTACAGCCATGAGCATACTAATTCGCGCAGAGCTAGGACAGCCAGGTTCT",
    ),
    // 18S rRNA (90-nt conserved small-subunit rRNA helix / SSU homolog)
    (
        "Homo sapiens",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTACGCACGGCCGGTACAGTGAAACTGCG",
    ),
    (
        "Mammalia",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTACGCACGGCCGGTACAGTGAAACTGCG",
    ),
    (
        "Corvus corax",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTACACACGGCCGGTACAGTGAAACTGCG",
    ),
    (
        "Octopus vulgaris",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTACAAACCCCCATACAGTGAAACTGCG",
    ),
    (
        "Apis mellifera",
        "18S rRNA",
        "TACCTGGTTGATCCTGCCAGTAGTTATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTCAGTGCAAGCCTTAAATCGGTGAAACCGCG",
    ),
    (
        "Animalia",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTACACACGGCCGGTACAGTGAAACTGCG",
    ),
    (
        "Plantae",
        "18S rRNA",
        "TACCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCATGTGTAAGTATGAACAAATTCAGACTGTGAAACTG",
    ),
    (
        "Fungi",
        "18S rRNA",
        "TATCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTATAAGCAATTTATACAGTGAAACTGC",
    ),
    (
        "Protista",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTATAAGCAACTGTATACTGTGAAACTG",
    ),
    (
        "Eukarya",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCATGTCTAAGTATAAGCAACGGTACAGTGAAACTGCG",
    ),
    (
        "Bacteria",
        "18S rRNA",
        "AGAGTTTGATCCTGGCTCAGATTGAACGCTGGCGGCAGGCCTAACACATGCAAGTCGAACGGTAACAGGAAGAAGCTTGCTTCTTTGCTG",
    ),
    (
        "Archaea",
        "18S rRNA",
        "ATTCCGGTTGATCCTGCCGGAGGCCACTGCTATTGGGGTTCGATTAAGCCATGCAAGTCGAACGGGACCCCTCGGGGTGTTTAGTGGCGG",
    ),
    (
        "LUCA",
        "18S rRNA",
        "AACCTGGTTGATCCTGCCAGTAGTCATATGCTTGTCTCAAAGATTAAGCCATGCAAGTCGAACGGACACAGCCGGTACAGTGAAACTGCG",
    ),
];

pub fn seed_molecular_sequences(path: &Path) -> Result<(), String> {
    let conn = open_db(path)?;
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM molecular_sequences", [], |r| r.get(0))
        .map_err(|e| format!("{e}"))?;
    if count >= SEED_SEQUENCES.len() as i64 {
        return Ok(());
    }
    for (taxon, marker, seq) in SEED_SEQUENCES {
        conn.execute(
            "INSERT OR IGNORE INTO molecular_sequences (taxon_id, marker, sequence, source)
             VALUES (?1, ?2, ?3, 'reference-seed')",
            params![taxon, marker, seq],
        )
        .map_err(|e| format!("Failed seeding molecular sequence: {e}"))?;
    }
    Ok(())
}

fn is_conservative_protein_sub(a: char, b: char) -> bool {
    const GROUPS: [&str; 6] = ["MILV", "FYW", "KRH", "DE", "STNQ", "AG"];
    GROUPS.iter().any(|g| g.contains(a) && g.contains(b))
}

fn is_conservative_dna_sub(a: char, b: char) -> bool {
    matches!((a, b), ('A', 'G') | ('G', 'A') | ('C', 'T') | ('T', 'C') | ('C', 'U') | ('U', 'C'))
}

pub fn levenshtein_distance(a: &str, b: &str) -> usize {
    let va: Vec<char> = a.chars().collect();
    let vb: Vec<char> = b.chars().collect();
    if va.is_empty() {
        return vb.len();
    }
    if vb.is_empty() {
        return va.len();
    }
    let mut prev: Vec<usize> = (0..=vb.len()).collect();
    let mut curr = vec![0usize; vb.len() + 1];
    for (i, &ca) in va.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &cb) in vb.iter().enumerate() {
            let cost = usize::from(ca != cb);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        prev.copy_from_slice(&curr);
    }
    prev[vb.len()]
}

pub fn align_sequences(seq_a: &str, seq_b: &str, is_protein: bool) -> (String, String, String, usize, usize, usize, usize) {
    let a: Vec<char> = seq_a.trim().to_uppercase().chars().collect();
    let b: Vec<char> = seq_b.trim().to_uppercase().chars().collect();
    let n = a.len();
    let m = b.len();

    let gap_penalty: i32 = -2;
    let mut dp = vec![vec![0i32; m + 1]; n + 1];

    for i in 0..=n {
        dp[i][0] = (i as i32) * gap_penalty;
    }
    for j in 0..=m {
        dp[0][j] = (j as i32) * gap_penalty;
    }

    for i in 1..=n {
        for j in 1..=m {
            let score = if a[i - 1] == b[j - 1] {
                3
            } else if (is_protein && is_conservative_protein_sub(a[i - 1], b[j - 1]))
                || (!is_protein && is_conservative_dna_sub(a[i - 1], b[j - 1]))
            {
                1
            } else {
                -1
            };
            dp[i][j] = (dp[i - 1][j - 1] + score)
                .max(dp[i - 1][j] + gap_penalty)
                .max(dp[i][j - 1] + gap_penalty);
        }
    }

    let mut out_a = Vec::new();
    let mut out_b = Vec::new();
    let mut mask = Vec::new();
    let mut exact = 0usize;
    let mut conservative = 0usize;
    let mut mismatch = 0usize;
    let mut indels = 0usize;

    let mut i = n;
    let mut j = m;
    while i > 0 || j > 0 {
        if i > 0 && j > 0 {
            let score = if a[i - 1] == b[j - 1] {
                3
            } else if (is_protein && is_conservative_protein_sub(a[i - 1], b[j - 1]))
                || (!is_protein && is_conservative_dna_sub(a[i - 1], b[j - 1]))
            {
                1
            } else {
                -1
            };
            if dp[i][j] == dp[i - 1][j - 1] + score {
                out_a.push(a[i - 1]);
                out_b.push(b[j - 1]);
                if a[i - 1] == b[j - 1] {
                    mask.push('|');
                    exact += 1;
                } else if score > 0 {
                    mask.push(':');
                    conservative += 1;
                } else {
                    mask.push('.');
                    mismatch += 1;
                }
                i -= 1;
                j -= 1;
                continue;
            }
        }
        if i > 0 && dp[i][j] == dp[i - 1][j] + gap_penalty {
            out_a.push(a[i - 1]);
            out_b.push('-');
            mask.push('-');
            indels += 1;
            i -= 1;
        } else {
            out_a.push('-');
            out_b.push(b[j - 1]);
            mask.push('-');
            indels += 1;
            j -= 1;
        }
    }

    out_a.reverse();
    out_b.reverse();
    mask.reverse();
    (
        out_a.into_iter().collect(),
        out_b.into_iter().collect(),
        mask.into_iter().collect(),
        exact,
        conservative,
        mismatch,
        indels,
    )
}

fn resolve_sequence_with_lineage(
    path: &Path,
    taxon: &str,
    lineage: &[String],
    marker: &str,
) -> Result<(String, String), String> {
    if let Some(seq) = cache_get_sequence(path, taxon, marker)? {
        return Ok((taxon.to_string(), seq));
    }
    for anc in lineage.iter().rev() {
        let trimmed = anc.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(seq) = cache_get_sequence(path, trimmed, marker)? {
            return Ok((trimmed.to_string(), seq));
        }
    }
    if let Some(seq) = cache_get_sequence(path, "LUCA", marker)? {
        return Ok(("LUCA".to_string(), seq));
    }
    Err(format!("No sequence data found for '{taxon}' ({marker})"))
}

pub fn parse_fasta(fasta_text: &str) -> Vec<(String, String)> {
    let mut records = Vec::new();
    let mut current_id: Option<String> = None;
    let mut current_seq = String::new();

    for raw_line in fasta_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(header) = line.strip_prefix('>') {
            if let Some(id) = current_id.take() {
                if !current_seq.is_empty() {
                    records.push((id, std::mem::take(&mut current_seq)));
                }
            }
            let cleaned_id = header
                .split('|')
                .next()
                .unwrap_or(header)
                .trim()
                .to_string();
            current_id = Some(cleaned_id);
        } else if current_id.is_some() {
            let cleaned: String = line
                .chars()
                .filter(|c| c.is_ascii_alphabetic())
                .map(|c| c.to_ascii_uppercase())
                .collect();
            current_seq.push_str(&cleaned);
        }
    }
    if let Some(id) = current_id {
        if !current_seq.is_empty() {
            records.push((id, current_seq));
        }
    }
    records
}

#[tauri::command]
pub fn compare_molecular_markers(
    app: AppHandle,
    taxon_a: String,
    taxon_b: String,
    lineage_a: Vec<String>,
    lineage_b: Vec<String>,
    marker: String,
    mrca_mya: Option<f64>,
) -> Result<AlignmentResult, String> {
    let path = db_path(&app)?;
    seed_molecular_sequences(&path)?;

    let (resolved_a, seq_a) = resolve_sequence_with_lineage(&path, &taxon_a, &lineage_a, &marker)?;
    let (resolved_b, seq_b) = resolve_sequence_with_lineage(&path, &taxon_b, &lineage_b, &marker)?;

    let is_protein = marker.eq_ignore_ascii_case("Cytochrome c");
    let (aligned_a, aligned_b, diff_mask, exact_matches, conservative_subs, mismatches, indels) =
        align_sequences(&seq_a, &seq_b, is_protein);

    let total_len = aligned_a.len().max(1);
    let identity_pct = ((exact_matches as f64 / total_len as f64) * 1000.0).round() / 10.0;
    let lev = levenshtein_distance(&seq_a, &seq_b);

    let divergence_rate_per_100mya = mrca_mya.and_then(|mya| {
        if mya > 0.05 {
            let diff_pct = 100.0 - identity_pct;
            Some(((diff_pct / (mya / 100.0)) * 100.0).round() / 100.0)
        } else {
            None
        }
    });

    Ok(AlignmentResult {
        taxon_a,
        taxon_b,
        resolved_a,
        resolved_b,
        marker,
        is_protein,
        identity_pct,
        exact_matches,
        conservative_subs,
        mismatches,
        indels,
        levenshtein_distance: lev,
        aligned_a,
        aligned_b,
        diff_mask,
        divergence_rate_per_100mya,
    })
}

#[tauri::command]
pub fn import_fasta_sequences(
    app: AppHandle,
    fasta_text: String,
    marker: String,
) -> Result<usize, String> {
    let parsed = parse_fasta(&fasta_text);
    if parsed.is_empty() {
        return Err("No valid FASTA sequences (>TaxonName) found".to_string());
    }
    let path = db_path(&app)?;
    seed_molecular_sequences(&path)?;
    for (taxon, seq) in &parsed {
        cache_put_sequence(&path, taxon, &marker, seq, "user-fasta")?;
    }
    Ok(parsed.len())
}

#[tauri::command]
pub fn list_seeded_markers(app: AppHandle) -> Result<Vec<String>, String> {
    let path = db_path(&app)?;
    seed_molecular_sequences(&path)?;
    Ok(MARKERS.iter().map(|s| (*s).to_string()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn alignment_identical_returns_100_percent() {
        let seq = "GDVEKGKKIFIMKCSQCHTV";
        let (aa, ab, mask, exact, cons, mis, indels) = align_sequences(seq, seq, true);
        assert_eq!(aa, seq);
        assert_eq!(ab, seq);
        assert_eq!(mask, "|".repeat(seq.len()));
        assert_eq!(exact, seq.len());
        assert_eq!(cons, 0);
        assert_eq!(mis, 0);
        assert_eq!(indels, 0);
        assert_eq!(levenshtein_distance(seq, seq), 0);
    }

    #[test]
    fn alignment_counts_substitutions_and_indels() {
        let (aa, ab, _mask, exact, cons, mis, indels) =
            align_sequences("GDVEKGKKIF", "GDIEKGKIF", true);
        assert_eq!(aa.len(), ab.len());
        assert!(exact >= 7);
        assert_eq!(cons, 1); // V <-> I conservative hydrophobic substitution
        assert_eq!(mis, 0);
        assert_eq!(indels, 1); // single K deletion
        assert_eq!(levenshtein_distance("GDVEKGKKIF", "GDIEKGKIF"), 2);
    }

    #[test]
    fn parse_fasta_extracts_multiple_entries() {
        let fasta = ">Homo sapiens\nGDVEKGKKIF\nIMKCSQCHTV\n>Panthera leo\nGDVEKGKKIFVQKCAQCHTV\n";
        let parsed = parse_fasta(fasta);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "Homo sapiens");
        assert_eq!(parsed[0].1, "GDVEKGKKIFIMKCSQCHTV");
        assert_eq!(parsed[1].0, "Panthera leo");
    }

    #[test]
    fn seed_populates_database() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ets_genomics_test_{}_{}", std::process::id(), nanos));
        let path = dir.join("test.db");
        seed_molecular_sequences(&path).unwrap();
        let seq = cache_get_sequence(&path, "Homo sapiens", "Cytochrome c")
            .unwrap()
            .unwrap();
        assert!(seq.starts_with("GDVEKG"));
        let _ = fs::remove_dir_all(dir);
    }
}
