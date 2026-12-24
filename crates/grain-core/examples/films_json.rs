//! Prints the film stocks as JSON, for the browser preview of the screens
//! (`cargo run --example films_json > ../../src/fake-films.json`).
fn main() {
    println!("{}", serde_json::to_string_pretty(&grain_core::films()).unwrap());
}
