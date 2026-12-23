The idea is to create an open source harness for building e-commerce websites. I love how https://shell.app/ looks but I want it to be open. So, lets emulate the three pane design with agent / menu / preview (or app). 

The harness should have these key features
- Bring your own AI via openclaw or similar
- Spin up multiple agents to complete a task
- Core menu with: home, inbox, website, payments, ... custom data
- Spin up custom data and UI based on the use case

The underlying technology
- Emdash CMS for the website
- Stripe for payments

End goal is to be able to create a fully featured e-commerce site based on these technologies but it should be built with a data layer to make it plug and play. Take advantage of the work done in emdash to make this seamless.