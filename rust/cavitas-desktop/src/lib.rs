//! Window-independent native input sessions and the actual custom-protocol handler.
pub mod session;
pub mod run_context;
pub mod smooth_frames;
pub mod protocol;
#[cfg(feature="window")]
pub mod window;
#[cfg(feature="window")]
mod agent_bridge;
#[cfg(feature="window")]
mod menu;
#[cfg(feature="window")]
mod present;
#[cfg(feature="window")]
mod windows;
#[cfg(feature="window")]
mod cloud_link;
#[cfg(feature="window")]
mod cavity_search;
#[cfg(test)]
mod oracle_tests;
pub mod export;
#[cfg(test)]
mod protocol_tests;
#[cfg(test)]
mod identity_tests;
pub mod files;
pub mod linked;
