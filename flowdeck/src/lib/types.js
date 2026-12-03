globalThis.FD = globalThis.FD || {};
FD.version = '0.4.5';

FD.types = {
  JobStatus: {
    IDLE: 'idle',
    RUNNING: 'running',
    PAUSED: 'paused',
    QUOTA_PAUSED: 'quota_paused',
    DONE: 'done'
  },
  PromptStatus: {
    PENDING: 'pending',
    IN_PROGRESS: 'in_progress',
    COMPLETED: 'completed',
    FAILED: 'failed',
    QUOTA_BLOCKED: 'quota_blocked'
  },
  ErrorType: {
    TRANSIENT: 'transient',
    CONTENT_REJECTION: 'content_rejection',
    QUOTA: 'quota',
    ACTUATOR_BROKEN: 'actuator_broken',
    DUPLICATE_SUSPECT: 'duplicate_suspect'
  },
  Msg: {
    MOUNT_PANEL: 'MOUNT_PANEL',
    SAVE_IMAGE: 'SAVE_IMAGE',
    DOWNLOAD_DONE: 'DOWNLOAD_DONE',
    DOWNLOAD_FAILED: 'DOWNLOAD_FAILED',
    NOTIFY: 'NOTIFY',
    HEARTBEAT: 'HEARTBEAT'
  }
};
