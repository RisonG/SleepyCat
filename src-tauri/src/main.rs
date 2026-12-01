#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(action) = sleepycat_lib::parse_admin_autostart_cli_action(&args) {
        let code = sleepycat_lib::run_admin_autostart_cli(action);
        std::process::exit(code);
    }
    sleepycat_lib::run();
}
