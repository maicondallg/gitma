#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend;

use backend::*;
use std::sync::Arc;
use tauri::{Emitter, State};

type BackendState = Arc<Backend>;
type RpcResult<T> = Result<T, serde_json::Value>;

async fn run<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> RpcResult<T> {
    tauri::async_runtime::spawn_blocking(job).await
        .map_err(|error| serde_json::json!({"category":"process", "message":"Falha ao executar tarefa", "details": error.to_string()}))?
        .map_err(|error| serde_json::to_value(error).unwrap_or_else(|_| serde_json::json!({"category":"process", "message":"Falha no Git"})))
}

#[tauri::command]
async fn open_repository(
    state: State<'_, BackendState>,
    app: tauri::AppHandle,
    path: String,
) -> RpcResult<Session> {
    let state = state.inner().clone();
    run(move || {
        state.open(path, move |event| {
            let _ = app.emit("repo-changed", event);
        })
    })
    .await
}

#[tauri::command]
async fn close_repository(state: State<'_, BackendState>, session_id: String) -> RpcResult<()> {
    let state = state.inner().clone();
    run(move || state.close(&session_id)).await
}

#[tauri::command]
async fn get_snapshot(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
) -> RpcResult<Snapshot> {
    let state = state.inner().clone();
    run(move || state.snapshot(&session_id, request_id)).await
}

#[tauri::command]
async fn get_history(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    page: usize,
    all_branches: Option<bool>,
) -> RpcResult<History> {
    let state = state.inner().clone();
    run(move || state.history(&session_id, request_id, page, all_branches)).await
}

#[tauri::command]
async fn get_commit_files(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    oid: String,
) -> RpcResult<CommitFiles> {
    let state = state.inner().clone();
    run(move || state.commit_files(&session_id, request_id, &oid)).await
}

#[tauri::command]
async fn get_file_preview(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    file_id: String,
) -> RpcResult<Preview> {
    let state = state.inner().clone();
    run(move || state.file_preview(&session_id, request_id, &file_id)).await
}

#[tauri::command]
async fn apply_operation(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    operation: Operation,
    file_ids: Vec<String>,
    message: String,
) -> RpcResult<OperationResult> {
    let state = state.inner().clone();
    run(move || state.apply_operation(&session_id, request_id, operation, &file_ids, &message))
        .await
}

#[tauri::command]
async fn clone_repository(
    state: State<'_, BackendState>,
    app: tauri::AppHandle,
    source: String,
    destination: String,
) -> RpcResult<Session> {
    let state = state.inner().clone();
    run(move || {
        let dest_path = std::path::PathBuf::from(&destination);
        gitma_core::git::operations::clone_repository(&source, &dest_path)?;
        state.open(destination, move |event| {
            let _ = app.emit("repo-changed", event);
        })
    })
    .await
}

#[tauri::command]
async fn init_repository(
    state: State<'_, BackendState>,
    app: tauri::AppHandle,
    path: String,
    default_branch: Option<String>,
) -> RpcResult<Session> {
    let state = state.inner().clone();
    run(move || {
        let repo_path = std::path::PathBuf::from(&path);
        gitma_core::git::operations::init_repository(&repo_path, default_branch.as_deref())?;
        state.open(path, move |event| {
            let _ = app.emit("repo-changed", event);
        })
    })
    .await
}

#[tauri::command]
fn startup_options() -> serde_json::Value {
    let args: Vec<_> = std::env::args().collect();
    let repo = args
        .windows(2)
        .find(|pair| pair[0] == "--repo")
        .map(|pair| pair[1].clone());
    let fixture = args
        .windows(2)
        .find(|pair| pair[0] == "--fixture")
        .map(|pair| pair[1].clone());
    serde_json::json!({"repo":repo,"fixture":fixture})
}

#[tauri::command]
async fn get_blame(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    path: String,
    commit_oid: Option<String>,
) -> RpcResult<BlameResult> {
    let state = state.inner().clone();
    run(move || state.file_blame(&session_id, request_id, &path, commit_oid.as_deref())).await
}

#[tauri::command]
async fn get_file_history(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    path: String,
    max_count: Option<usize>,
) -> RpcResult<FileHistoryResult> {
    let state = state.inner().clone();
    run(move || state.file_history(&session_id, request_id, &path, max_count)).await
}

#[tauri::command]
async fn get_file_history_preview(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    oid: String,
    path: String,
) -> RpcResult<Preview> {
    let state = state.inner().clone();
    run(move || state.file_history_preview(&session_id, request_id, &oid, &path)).await
}

#[tauri::command]
async fn get_reflog(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    limit: Option<usize>,
) -> RpcResult<ReflogResult> {
    let state = state.inner().clone();
    run(move || state.reflog(&session_id, request_id, limit)).await
}

#[tauri::command]
async fn compare_commits(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    base_oid: String,
    target_oid: String,
) -> RpcResult<CommitFiles> {
    let state = state.inner().clone();
    run(move || state.compare_commits(&session_id, request_id, &base_oid, &target_oid)).await
}

#[tauri::command]
async fn get_branches(state: State<'_, BackendState>, session_id: String) -> RpcResult<BranchRefs> {
    let state = state.inner().clone();
    run(move || state.get_branches(&session_id)).await
}

#[tauri::command]
async fn get_remotes(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
) -> RpcResult<RemotesResult> {
    let state = state.inner().clone();
    run(move || state.get_remotes(&session_id, request_id)).await
}

#[tauri::command]
async fn get_repo_files(
    state: State<'_, BackendState>,
    session_id: String,
    request_id: u64,
    commit_oid: Option<String>,
) -> RpcResult<RepoTreeResult> {
    let state = state.inner().clone();
    run(move || state.repo_files(&session_id, request_id, commit_oid.as_deref())).await
}

#[tauri::command]
async fn get_auth_state(
    state: State<'_, BackendState>,
    session_id: String,
    force_refresh: Option<bool>,
) -> RpcResult<RepoAuthState> {
    let state = state.inner().clone();
    run(move || state.get_auth_state(&session_id, force_refresh.unwrap_or(false))).await
}

#[tauri::command]
async fn set_repo_account(
    state: State<'_, BackendState>,
    session_id: String,
    account_id: String,
) -> RpcResult<RepoAuthState> {
    let state = state.inner().clone();
    run(move || state.set_repo_account(&session_id, &account_id)).await
}

fn release_notes_url(version: Option<&str>) -> String {
    if let Some(raw) = version {
        let trimmed = raw.trim();
        let clean = trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);
        if !clean.is_empty()
            && clean
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        {
            return format!("https://github.com/maicondallg/gitma/releases/tag/v{clean}");
        }
    }
    "https://github.com/maicondallg/gitma/releases/latest".to_string()
}

#[tauri::command]
async fn open_release_notes(version: Option<String>) -> RpcResult<()> {
    let url = release_notes_url(version.as_deref());
    run(move || {
        gitma_core::git::operations::open_browser(&url)?;
        Ok(())
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .manage(Arc::new(Backend::default()))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .on_window_event(|_, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                gitma_core::git::runner::cancel_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_repository,
            close_repository,
            clone_repository,
            init_repository,
            get_snapshot,
            get_history,
            get_commit_files,
            get_file_preview,
            apply_operation,
            get_blame,
            get_file_history,
            get_file_history_preview,
            get_reflog,
            compare_commits,
            get_branches,
            get_remotes,
            get_repo_files,
            get_auth_state,
            set_repo_account,
            startup_options,
            open_release_notes
        ])
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Gitma");
}

#[cfg(test)]
mod tests {
    use super::release_notes_url;

    #[test]
    fn builds_valid_release_tag_urls() {
        assert_eq!(
            release_notes_url(Some("0.1.18")),
            "https://github.com/maicondallg/gitma/releases/tag/v0.1.18"
        );
        assert_eq!(
            release_notes_url(Some("v0.1.18")),
            "https://github.com/maicondallg/gitma/releases/tag/v0.1.18"
        );
        assert_eq!(
            release_notes_url(Some("  V0.2.0  ")),
            "https://github.com/maicondallg/gitma/releases/tag/v0.2.0"
        );
    }

    #[test]
    fn falls_back_to_latest_on_empty_or_invalid_version() {
        let latest = "https://github.com/maicondallg/gitma/releases/latest";
        assert_eq!(release_notes_url(None), latest);
        assert_eq!(release_notes_url(Some("")), latest);
        assert_eq!(release_notes_url(Some("   ")), latest);
        assert_eq!(release_notes_url(Some("0.1.18&calc.exe")), latest);
        assert_eq!(release_notes_url(Some("../evil")), latest);
    }
}
