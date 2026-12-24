import cron from 'node-cron';
import {
  cronSchedule, isFeatureEnabled, webAdminPassword, webAdminUsername, webPort,
} from './src/config';
import actualAi, { operationalDatabase } from './src/container';
import installProcessGuards from './src/utils/process-guards';
import ChildRunner, { isRunOnceChild } from './src/utils/child-run';
import ProposalWorkflowService from './src/operations/proposal-workflow-service';
import AdminServer from './src/web/admin-server';

if (isRunOnceChild()) {
  // Spawned by the scheduler below for a single classification; the process exits afterwards.
  installProcessGuards(false);
  void actualAi.classify();
} else {
  const isScheduled = cron.validate(cronSchedule);
  const isWebEnabled = webPort > 0;
  if (!isFeatureEnabled('classifyOnStartup') && !isScheduled && !isWebEnabled) {
    console.error('classifyOnStartup not set or invalid cron schedule:', cronSchedule);
    process.exit(1);
  }
  if (isWebEnabled && !operationalDatabase) {
    console.error('WEB_PORT requires OPERATIONAL_DB_PATH so proposals can be persisted');
    process.exit(1);
  }
  if (isWebEnabled && !webAdminPassword) {
    console.error('WEB_PORT requires WEB_ADMIN_PASSWORD');
    process.exit(1);
  }

  installProcessGuards(isScheduled);

  let adminServer: AdminServer | undefined;
  if (isWebEnabled && operationalDatabase) {
    adminServer = new AdminServer(
      operationalDatabase,
      new ProposalWorkflowService(operationalDatabase),
      { port: webPort, username: webAdminUsername, password: webAdminPassword },
    );
    void adminServer.start()
      .then((port) => console.log(`Administration interface listening on port ${port}`))
      .catch((error: unknown) => {
        console.error('Failed to start administration interface:', error);
        process.exit(1);
      });
  }

  const stopApplication = (runner?: ChildRunner) => {
    (['SIGTERM', 'SIGINT'] as const).forEach((signal) => {
      process.on(signal, () => {
        runner?.stop(signal);
        if (adminServer) {
          void adminServer.stop().finally(() => process.exit(0));
          return;
        }
        process.exit(0);
      });
    });
  };

  if (isScheduled) {
    // Scheduled runs go through a child process so a long-lived container keeps importing.
    const runner = new ChildRunner();
    cron.schedule(cronSchedule, () => {
      runner.start();
    });

    stopApplication(runner);

    console.log('Application started');
    if (isFeatureEnabled('classifyOnStartup')) {
      runner.start();
    } else {
      console.log('Application started, waiting for cron schedule:', cronSchedule);
    }
  } else {
    // Without a schedule the process classifies once and exits, so it always has fresh state.
    console.log('Application started');
    stopApplication();
    if (isFeatureEnabled('classifyOnStartup')) {
      void actualAi.classify();
    } else {
      console.log('Application started, waiting for administration interface requests');
    }
  }
}
