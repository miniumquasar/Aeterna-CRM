# The assistant

**Assistant**, in the title bar, opens a conversation with an AI model that runs on this PC through Ollama, a free program. Nothing you ask, and nothing it reads, leaves the PC. It also writes the briefings on Forecast and in the client file.

It can be wrong. Check anything that matters against the records.

## Setting it up

The assistant checks that it can run before anything else. When it can't, it says what is missing and what to do, in steps for this kind of PC:

| What it says | What to do |
|---|---|
| **Ollama isn't installed** | Download Ollama from ollama.com/download and install it. Then start it, and download the model. |
| **Ollama is installed, but isn't running** | Start Ollama. On Windows it is in the Start menu and runs by the clock. On a Mac, open it from Applications; it runs in the menu bar. On Linux, run `ollama serve`, or `sudo systemctl start ollama` when it was installed as a service. |
| **The model isn't on this PC yet** | A partner or manager chooses **Download the model here**: the progress shows, and the download can be cancelled. Or run `ollama pull llama3.1:8b` (or the model chosen) in a terminal. |

The model is several gigabytes. It downloads once, then works without the internet. Keep the app open until the download finishes; the download is recorded in the audit log.

While the assistant isn't ready, the screen checks again every 10 seconds, so starting Ollama shows without a click. **Check again** checks at once.

The app talks to Ollama at 127.0.0.1, port 11434, on this PC only. It never uses "localhost": on Windows that can mean an address Ollama doesn't listen on.

## Choosing a model

**Settings → Assistant** shows how it stands and the model in use: `llama3.1:8b` unless another is chosen. A partner or manager chooses any model already on this PC, or types another model's name from ollama.com/library. Every PC in the practice uses the same model name, and downloads it once.

`llama3.1:8b` and `mistral:7b` need about 8 GB of free memory. A smaller model answers faster on an older PC.

## Conversations

Ask about clients, deadlines, tasks, money, AML and Companies House. To answer, the assistant can:

- find clients, and read a client's record and services;
- list open deadlines, the clients with overdue deadlines, and open tasks;
- say what is owed and overdue, for one client or the whole practice;
- read a client's AML standing;
- count current clients by type;
- read what Companies House has noticed about client companies.

It can also **add a task**, which goes through the same rules and audit trail as the Tasks screen, and is refused while the app is read-only.

It works with exactly the access of the person signed in: staff reach their own clients only. It is never given a client's tax references, NI number or authentication codes: those are withheld from everything it reads, even a note that quotes one. It makes at most three look-ups for one question, and each answer shows the look-ups it made, so they can be checked.

Choose a client under *About a client* (or open the assistant from a client file) so "this client" means them.

Conversations are kept so they can be read again, listed at the left. Each is its owner's; partners and managers can read every one, but only the owner carries a conversation on. Deleting a conversation leaves any task the assistant added.

## Briefings

- **Forecast → Briefing from the assistant**: where the pressure falls in the months ahead, what is overdue, and the money. It is given the open deadlines by month, kind and person, open tasks and work in progress, the recurring fees, what is owed and overdue, and the AML standing of the practice.
- **Client file → Briefing from the assistant**: what needs doing for the client, most urgent first, and anything at risk. It is given the client's facts and services, open deadlines and tasks, money owed, AML standing, open data issues, and Companies House changes from the last 90 days.

The briefing card shows only once the assistant is ready on this PC. **What the assistant was given** shows exactly the text it read, to check its answer against. It is never given a password, tax reference, NI number or authentication code.

## When something goes wrong

| Message | What it means |
|---|---|
| The assistant took too long to answer | Large models are slow on some PCs. Ask a shorter question, or choose a smaller model in Settings → Assistant. |
| The model “…” isn't downloaded | The model chosen in Settings isn't on this PC. Download it, or choose another. |
| There is no model called “…” | The name in Settings is mistyped. |
| The assistant isn't running | Ollama has stopped. Start it, then **Check again**. |
