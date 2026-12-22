# Energy Genius agent (sample)

An exported Copilot Studio agent, kept here as a sample. The agent is named **Lab Provisioning Assistant** (display name in
`agent.mcs.yml`); the folder was called `Energy Genius` at the repository root before it moved here.

It is not used by the portal, the labs, the lab builder or any workflow: nothing reads these files. They are the Copilot Studio
agent definition files (`.mcs.yml`) for the agent, kept so its instructions and topics can be read without signing in to
Copilot Studio.

| File or folder | What it holds |
|----------------|---------------|
| `agent.mcs.yml` | The agent's name, instructions and configuration |
| `settings.mcs.yml` | The agent's settings |
| `icon.png` | The agent's icon |
| `topics/` | One `.topic.mcs.yml` or `.mcs.yml` file per topic (greeting, lab browsing, provisioning, validation, and so on) |

The instructions list the labs by an older numbering and names, so treat the content as an example of how an agent for this
portal can be set up, not as a current description of the labs.
